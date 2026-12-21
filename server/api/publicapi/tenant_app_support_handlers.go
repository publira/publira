package publicapi

import (
	"context"

	"golang.org/x/mod/semver"

	"github.com/publira/publira/server/internal/buildinfo"
	publirav1 "github.com/publira/publira/server/internal/proto/gen/publira/v1"
)

// publicAPIStableRelease is the release from which publira.v1 only grows: an
// app built from it or any later release keeps working with every later
// release that serves publira.v1.
const publicAPIStableRelease = "1.0.0"

// installReleases reads the release this binary was built from and the one
// before it. A test replaces it, since nothing stamps a test binary.
var installReleases = func() (release, previous string) {
	return buildinfo.Release(), buildinfo.PreviousRelease()
}

// GetTenantAppSupport answers which releases of the tenant's app the install
// serves, from the release this binary was built from.
func (s *apiServer) GetTenantAppSupport(
	ctx context.Context,
	req *publirav1.GetTenantAppSupportRequest,
) (*publirav1.GetTenantAppSupportResponse, error) {
	if _, err := s.tenantByContext(ctx, req.Tenant); err != nil {
		return nil, err
	}

	release, previous := installReleases()
	return &publirav1.GetTenantAppSupportResponse{
		InstallRelease:   release,
		OldestAppRelease: oldestAppRelease(release, previous),
	}, nil
}

// oldestAppRelease is the oldest release an app can be built from and still be
// served by an install on release, whose previous release is previous ("" when
// unknown). Every release keeps working with the one before it, and a release
// from [publicAPIStableRelease] on also with every app built from that release
// or later, so there the answer is whichever of the two is older.
func oldestAppRelease(release, previous string) string {
	if release == "" {
		return ""
	}
	// A 0.x release, or a prerelease of the stable one, is held to the
	// release before it alone.
	if semver.Compare("v"+release, "v"+publicAPIStableRelease) < 0 {
		return previous
	}
	if previous != "" && semver.Compare("v"+previous, "v"+publicAPIStableRelease) < 0 {
		return previous
	}
	return publicAPIStableRelease
}
