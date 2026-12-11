package opensearchbackend

import (
	"fmt"
	"io"
	"net/http"
)

// maxAnswerBytes bounds what a [boundedTransport] reads of one answer. What an
// engine answers to the requests sent through it is far smaller: the error
// naming why it refused an analysis definition, what it says about itself,
// the names of its nodes' plugins.
const maxAnswerBytes = 64 << 10

// errAnswerTooLarge ends an answer that runs past maxAnswerBytes.
var errAnswerTooLarge = fmt.Errorf("the answer is longer than %d KiB", maxAnswerBytes>>10)

// boundedTransport ends the body of every answer base gives with
// errAnswerTooLarge once it runs past maxAnswerBytes. It sits under the
// client rather than around the reads here, because the client reads answers
// of its own too, such as the GET / it checks a node's health with, and reads
// each whole.
type boundedTransport struct {
	base http.RoundTripper
}

func (t boundedTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(req)
	if resp != nil && resp.Body != nil {
		resp.Body = &boundedBody{ReadCloser: resp.Body, left: maxAnswerBytes}
	}
	return resp, err
}

// boundedBody reads at most left bytes more of its ReadCloser, and fails once
// there is more.
type boundedBody struct {
	io.ReadCloser
	left     int64
	exceeded bool
}

func (b *boundedBody) Read(p []byte) (int, error) {
	if b.exceeded {
		return 0, errAnswerTooLarge
	}
	// One byte past what is left is enough to tell that the answer goes on.
	if int64(len(p)) > b.left+1 {
		p = p[:b.left+1]
	}
	n, err := b.ReadCloser.Read(p)
	if int64(n) > b.left {
		n, b.left, b.exceeded = int(b.left), 0, true
		return n, errAnswerTooLarge
	}
	b.left -= int64(n)
	return n, err
}
