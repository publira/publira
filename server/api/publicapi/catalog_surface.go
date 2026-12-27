package publicapi

import (
	"connectrpc.com/connect/v2"

	"github.com/publira/publira/server/api/protomapper"
	"github.com/publira/publira/server/internal/pagination"
	publirattypesv1 "github.com/publira/publira/server/internal/proto/gen/publira/types/v1"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// callingSurface resolves the surface a read or write names into the value the
// queries filter by. Every catalog read, and every member read or write that
// acts on a work, resolves it before anything else, so a work the caller's
// surface may not show never reaches a response.
func callingSurface(surface publirattypesv1.ClientSurface) (string, error) {
	stored, err := protomapper.ClientSurfaceToStored(surface)
	if err != nil {
		return "", connect.NewError(connect.CodeInvalidArgument, "surface is not supported")
	}
	return stored, nil
}

// surfaceTokenKey is the leading key of every token of a list read that names a
// surface. The surface decides which rows a list holds, as a filter does, so a
// token names the surface it was built on and a read from another surface
// refuses it rather than applying its boundary to a different list. A web URL opened in the app
// through a deep link is where one would otherwise cross over.
func surfaceTokenKey(surface string) string {
	return "surface:" + surface
}

// decodeSurfaceToken decodes a token and strips the surface it was built on,
// for a list that reads the rest of the token elsewhere. Any error is
// rpcerrors.NewPageTokenError's, and a token of another surface is one.
func decodeSurfaceToken(raw, surface string) (pagination.Cursor, error) {
	_, cursor, err := decodeSurfacePageToken(raw, surface, func(cursor pagination.Cursor) (pagination.Cursor, error) {
		return cursor, nil
	})
	return cursor, err
}

// decodeSurfacePageToken is rpcerrors.DecodePageToken for a list a surface
// narrows: decode reads the keys that follow the surface's.
func decodeSurfacePageToken[K any](raw, surface string, decode func(pagination.Cursor) (K, error)) (pagination.Cursor, K, error) {
	return rpcerrors.DecodePageToken(raw, func(cursor pagination.Cursor) (K, error) {
		inner, err := cursor.Unbind(surfaceTokenKey(surface))
		if err != nil {
			var none K
			return none, err
		}
		return decode(inner)
	})
}

// bindSurfaceTokens puts the surface of the read in front of each token a
// response hands back. An empty token stays empty.
func bindSurfaceTokens(surface string, tokens ...*string) {
	pagination.BindTokens(surfaceTokenKey(surface), tokens...)
}
