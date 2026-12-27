package coinexpiry

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"testing"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
)

// scriptedQueries answers each call with the next batch. A call past the last
// one fails, so a loop that does not stop ends the test instead of hanging it.
type scriptedQueries struct {
	batches []scriptedBatch
	asked   []int32
}

type scriptedBatch struct {
	expired int
	err     error
}

func (q *scriptedQueries) ExpireLapsedCoinGrantsAcrossTenants(_ context.Context, batch int32) ([]dbmodels.ExpireLapsedCoinGrantsAcrossTenantsRow, error) {
	call := len(q.asked)
	q.asked = append(q.asked, batch)
	if call >= len(q.batches) {
		return nil, errors.New("called past the last scripted batch")
	}
	next := q.batches[call]
	return make([]dbmodels.ExpireLapsedCoinGrantsAcrossTenantsRow, next.expired), next.err
}

type logLine struct {
	Level   string `json:"level"`
	Error   string `json:"error"`
	Expired int    `json:"expired"`
	Count   int    `json:"count"`
}

func TestRunOnceExpiresBatchesUntilOneComesBackShort(t *testing.T) {
	t.Parallel()

	refused := errors.New("connection refused")
	tests := []struct {
		name      string
		batches   []scriptedBatch
		wantCalls int
		wantLogs  []logLine
	}{
		{
			name:      "nothing due",
			batches:   []scriptedBatch{{expired: 0}},
			wantCalls: 1,
		},
		{
			name:      "full batches and a short one",
			batches:   []scriptedBatch{{expired: batchSize}, {expired: batchSize}, {expired: 3}},
			wantCalls: 3,
			wantLogs:  []logLine{{Level: "INFO", Count: 2*batchSize + 3}},
		},
		{
			name:      "a backlog that ends on a full batch",
			batches:   []scriptedBatch{{expired: batchSize}, {expired: 0}},
			wantCalls: 2,
			wantLogs:  []logLine{{Level: "INFO", Count: batchSize}},
		},
		{
			name:      "a failed batch after a full one",
			batches:   []scriptedBatch{{expired: batchSize}, {err: refused}, {expired: 3}},
			wantCalls: 2,
			wantLogs: []logLine{
				{Level: "ERROR", Error: refused.Error(), Expired: batchSize},
				{Level: "INFO", Count: batchSize},
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			var logs bytes.Buffer
			queries := &scriptedQueries{batches: tt.batches}
			New(queries, slog.New(slog.NewJSONHandler(&logs, nil))).RunOnce(context.Background())

			if want := slices.Repeat([]int32{batchSize}, tt.wantCalls); !slices.Equal(queries.asked, want) {
				t.Errorf("batches asked for = %v, want %v", queries.asked, want)
			}
			var got []logLine
			for decoder := json.NewDecoder(&logs); decoder.More(); {
				var line logLine
				if err := decoder.Decode(&line); err != nil {
					t.Fatalf("decode the log: %v", err)
				}
				got = append(got, line)
			}
			if !slices.Equal(got, tt.wantLogs) {
				t.Errorf("logs = %+v, want %+v", got, tt.wantLogs)
			}
		})
	}
}
