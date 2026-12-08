package testutil

import (
	"bufio"
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// SMTPServer is an SMTP server on the loopback that keeps every message it
// accepts. It offers STARTTLS under a certificate for 127.0.0.1, which a
// process verifies once [TrustSMTPServers] has run, and AUTH PLAIN only once
// the connection is encrypted, as a provider that keeps passwords off the wire
// does: no test signs in over a connection in clear, which net/smtp allows only
// because the server is a loopback one. It takes any credentials, and accepts
// a message whether or not the client authenticated.
type SMTPServer struct {
	Host string
	Port int32

	offersAuth bool
	mu         sync.Mutex
	messages   []string
	logins     []SMTPLogin
	refusals   map[string]string
}

// SMTPLogin is a set of credentials a client authenticated with.
type SMTPLogin struct {
	Username string
	Password string
}

// StartSMTPServer serves until the test ends.
func StartSMTPServer(t *testing.T) *SMTPServer {
	t.Helper()
	return startSMTPServer(t, true)
}

// StartSMTPRelay is [StartSMTPServer] without AUTH: a relay that trusts
// whoever reaches it.
func StartSMTPRelay(t *testing.T) *SMTPServer {
	t.Helper()
	return startSMTPServer(t, false)
}

func startSMTPServer(t *testing.T, offersAuth bool) *SMTPServer {
	t.Helper()

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen for SMTP: %v", err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	addr := ln.Addr().(*net.TCPAddr)
	s := &SMTPServer{Host: addr.IP.String(), Port: int32(addr.Port), offersAuth: offersAuth} //nolint:gosec // a TCP port fits
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go s.serve(conn)
		}
	}()
	return s
}

// Messages are the DATA of every message accepted so far, headers and body,
// with the terminating dot removed.
func (s *SMTPServer) Messages() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.messages...)
}

// RefuseRecipient answers RCPT TO for address with reply, a whole SMTP reply
// line such as "550 5.1.1 No such user".
func (s *SMTPServer) RefuseRecipient(address, reply string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.refusals == nil {
		s.refusals = map[string]string{}
	}
	s.refusals[address] = reply
}

// Logins are the credentials of every AUTH accepted so far.
func (s *SMTPServer) Logins() []SMTPLogin {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]SMTPLogin(nil), s.logins...)
}

func (s *SMTPServer) serve(conn net.Conn) {
	defer func() { _ = conn.Close() }()
	r := bufio.NewReader(conn)
	reply := func(line string) { _, _ = fmt.Fprintf(conn, "%s\r\n", line) }
	encrypted := false

	reply("220 publira-test ESMTP")
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		verb, arg, _ := strings.Cut(strings.TrimSpace(line), " ")
		switch strings.ToUpper(verb) {
		case "EHLO":
			extensions := []string{"publira-test"}
			if !encrypted {
				extensions = append(extensions, "STARTTLS")
			}
			if encrypted && s.offersAuth {
				extensions = append(extensions, "AUTH PLAIN")
			}
			for i, extension := range extensions {
				separator := "-"
				if i == len(extensions)-1 {
					separator = " "
				}
				reply("250" + separator + extension)
			}
		case "HELO":
			reply("250 publira-test")
		case "STARTTLS":
			if encrypted {
				reply("503 5.5.1 TLS already active")
				continue
			}
			certificate, err := smtpCertificate()
			if err != nil {
				reply("454 4.7.0 TLS not available")
				continue
			}
			reply("220 2.0.0 Ready to start TLS")
			tlsConn := tls.Server(conn, &tls.Config{Certificates: []tls.Certificate{certificate}, MinVersion: tls.VersionTLS12})
			if err := tlsConn.Handshake(); err != nil {
				return
			}
			conn, r, encrypted = tlsConn, bufio.NewReader(tlsConn), true
		case "AUTH":
			if !encrypted {
				reply("530 5.7.0 Must issue a STARTTLS command first")
				continue
			}
			login, ok := s.plainLogin(arg)
			if !ok {
				reply("504 Unrecognized authentication")
				continue
			}
			s.mu.Lock()
			s.logins = append(s.logins, login)
			s.mu.Unlock()
			reply("235 Authentication successful")
		case "RCPT":
			address := strings.Trim(strings.TrimPrefix(strings.ToUpper(arg), "TO:"), "<>")
			s.mu.Lock()
			refusal, refused := s.refusals[strings.ToLower(address)]
			s.mu.Unlock()
			if refused {
				reply(refusal)
				continue
			}
			reply("250 OK")
		case "MAIL", "RSET", "NOOP":
			reply("250 OK")
		case "DATA":
			reply("354 End data with <CR><LF>.<CR><LF>")
			var data strings.Builder
			for {
				line, err := r.ReadString('\n')
				if err != nil {
					return
				}
				if line == ".\r\n" {
					break
				}
				data.WriteString(strings.TrimPrefix(line, "."))
			}
			s.mu.Lock()
			s.messages = append(s.messages, data.String())
			s.mu.Unlock()
			reply("250 OK")
		case "QUIT":
			reply("221 Bye")
			return
		default:
			reply("502 Command not implemented")
		}
	}
}

// plainLogin reads the initial response of an AUTH PLAIN command.
func (s *SMTPServer) plainLogin(arg string) (SMTPLogin, bool) {
	mechanism, response, _ := strings.Cut(arg, " ")
	if !s.offersAuth || !strings.EqualFold(mechanism, "PLAIN") {
		return SMTPLogin{}, false
	}
	decoded, err := base64.StdEncoding.DecodeString(response)
	if err != nil {
		return SMTPLogin{}, false
	}
	parts := bytes.Split(decoded, []byte{0})
	if len(parts) != 3 {
		return SMTPLogin{}, false
	}
	return SMTPLogin{Username: string(parts[1]), Password: string(parts[2])}, true
}

// smtpCertificate is the certificate every [SMTPServer] presents, made once per
// process. It is its own issuer, so trusting it as a root is all a client
// needs, and it names the loopback addresses and localhost, where the servers
// listen. It is valid from 1970 to 2100 so that a test on a fake clock, such as
// one in a synctest bubble, still verifies it.
var smtpCertificate = sync.OnceValues(func() (tls.Certificate, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return tls.Certificate{}, err
	}
	template := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: "publira-test SMTP"},
		NotBefore:             time.Unix(0, 0),
		NotAfter:              time.Date(2100, time.January, 1, 0, 0, 0, 0, time.UTC),
		KeyUsage:              x509.KeyUsageDigitalSignature | x509.KeyUsageCertSign,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
		IsCA:                  true,
		DNSNames:              []string{"localhost"},
		IPAddresses:           []net.IP{net.IPv4(127, 0, 0, 1), net.IPv6loopback},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, err
	}
	leaf, err := x509.ParseCertificate(der)
	if err != nil {
		return tls.Certificate{}, err
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key, Leaf: leaf}, nil
})

// TrustSMTPServers makes this process, and every child it starts, verify the
// certificate an [SMTPServer] presents, the way an install verifies its SMTP
// provider's: through the system's roots, which crypto/x509 reads from
// SSL_CERT_FILE once, at the first certificate the process verifies. A
// package that sends over TLS to an SMTPServer calls it from TestMain, before
// m.Run, and calls the returned func once m.Run is done. It fails when the
// process read the system's roots already, which would leave the certificate
// unverified.
func TrustSMTPServers() (func(), error) {
	certificate, err := smtpCertificate()
	if err != nil {
		return nil, fmt.Errorf("make the SMTP server certificate: %w", err)
	}
	file, err := os.CreateTemp("", "publira-test-smtp-*.pem")
	if err != nil {
		return nil, err
	}
	cleanup := func() { _ = os.Remove(file.Name()) }
	if err := errors.Join(
		pem.Encode(file, &pem.Block{Type: "CERTIFICATE", Bytes: certificate.Leaf.Raw}),
		file.Close(),
	); err != nil {
		cleanup()
		return nil, err
	}
	previous, wasSet := os.LookupEnv("SSL_CERT_FILE")
	if err := os.Setenv("SSL_CERT_FILE", file.Name()); err != nil {
		cleanup()
		return nil, err
	}
	restore := func() {
		if wasSet {
			_ = os.Setenv("SSL_CERT_FILE", previous)
		} else {
			_ = os.Unsetenv("SSL_CERT_FILE")
		}
		cleanup()
	}
	roots, err := x509.SystemCertPool()
	if err == nil {
		_, err = certificate.Leaf.Verify(x509.VerifyOptions{Roots: roots, DNSName: "127.0.0.1"})
	}
	if err != nil {
		restore()
		return nil, fmt.Errorf("the system's roots do not hold the SMTP server certificate; call TrustSMTPServers before anything verifies a certificate: %w", err)
	}
	return restore, nil
}

// MainTrustingSMTPServers is the body of a TestMain whose tests send over TLS
// to an [SMTPServer]: it runs m with [TrustSMTPServers] in force and answers
// the exit code.
func MainTrustingSMTPServers(m *testing.M) int {
	restore, err := TrustSMTPServers()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer restore()
	return m.Run()
}
