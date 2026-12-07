package adminapi

import (
	"sync"

	"github.com/google/uuid"
)

// maxSMTPTestSendsPerTenant is how many SMTP test sends one tenant may have
// under way in a process at once. A test send is somebody pressing a button
// and waiting for its answer, so a second one from the same tenant is a
// repeated press; and each one holds a connection to a host the tenant names
// for as long as that host takes to answer, which the tenant should not be
// able to multiply across a process every tenant shares.
const maxSMTPTestSendsPerTenant = 1

// inFlightSends counts the SMTP test sends each tenant has under way. Its zero
// value is ready to use.
type inFlightSends struct {
	mu      sync.Mutex
	running map[uuid.UUID]int
}

// acquire takes one of the tenant's test sends, and reports false when the
// tenant already has as many under way as it may. The caller calls release
// once its send is over.
func (s *inFlightSends) acquire(tenantID uuid.UUID) (release func(), ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.running[tenantID] >= maxSMTPTestSendsPerTenant {
		return nil, false
	}
	if s.running == nil {
		s.running = make(map[uuid.UUID]int)
	}
	s.running[tenantID]++
	var once sync.Once
	return func() {
		once.Do(func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.running[tenantID]--; s.running[tenantID] == 0 {
				delete(s.running, tenantID)
			}
		})
	}, true
}
