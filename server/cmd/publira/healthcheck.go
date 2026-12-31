package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"
)

// healthcheckTimeout is longer than the six seconds /readyz takes when each of
// a process's three logins hangs, so what it answers is reported, and shorter
// than the eight the Compose file allows.
const healthcheckTimeout = 7 * time.Second

// probe is what healthcheck asks of the processes the container runs.
type probe struct {
	path string
	// addrs is the listener of each process named.
	addrs []string
}

// parseHealthcheckFlags reads what healthcheck takes: the processes to ask,
// at the addresses the environment gives them, and which question to ask.
func parseHealthcheckFlags(args []string) (probe, error) {
	fs := flag.NewFlagSet("healthcheck", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	var livez bool
	fs.BoolVar(&livez, "livez", false, "")
	if err := fs.Parse(args); err != nil {
		return probe{}, err
	}
	p := probe{path: "/readyz"}
	if livez {
		p.path = "/livez"
	}
	for i, name := range fs.Args() {
		if slices.Contains(fs.Args()[:i], name) {
			return probe{}, fmt.Errorf("healthcheck names %q twice", name)
		}
		switch name {
		case "server":
			p.addrs = append(p.addrs, addrFromEnv("PUBLIRA_PUBLIC_API_ADDR", defaultAddr))
		case "worker":
			p.addrs = append(p.addrs, addrFromEnv("PUBLIRA_WORKER_ADDR", defaultWorkerAddr))
		default:
			return probe{}, fmt.Errorf("healthcheck asks server or worker, not %q", name)
		}
	}
	if len(p.addrs) == 0 {
		return probe{}, errors.New("healthcheck needs the processes to ask: server, worker, or both")
	}
	return p, nil
}

// healthcheck asks every process at once, so two whose logins hang take no
// longer than one, and reports each that does not answer 200 on stderr.
func healthcheck(p probe, stderr io.Writer) int {
	ctx, cancel := context.WithTimeout(context.Background(), healthcheckTimeout)
	defer cancel()

	results := make(chan error, len(p.addrs))
	for _, addr := range p.addrs {
		go func() { results <- ask(ctx, addr, p.path) }()
	}
	code := 0
	for range p.addrs {
		if err := <-results; err != nil {
			_, _ = io.WriteString(stderr, "publira: "+err.Error()+"\n")
			code = 1
		}
	}
	return code
}

// ask requests path from the process listening on addr. The connection is
// dialed to addr itself, because the net package takes an address that names
// every interface, such as ":8000", as this host, and a URL cannot hold one.
func ask(ctx context.Context, addr, path string) error {
	client := &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			var d net.Dialer
			return d.DialContext(ctx, network, addr)
		},
		DisableKeepAlives: true,
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost"+path, http.NoBody)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("%s of %s: %w", path, addr, err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 4<<10))
		return fmt.Errorf("%s of %s answered %s: %s", path, addr, res.Status, strings.TrimSpace(string(body)))
	}
	return nil
}
