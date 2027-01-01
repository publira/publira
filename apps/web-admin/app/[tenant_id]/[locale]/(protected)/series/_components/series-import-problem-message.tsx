"use client";

import { ClientMessage } from "#components/client-message";
import {
  SERIES_IMPORT_MAX_EPISODE_PAGES,
  SERIES_IMPORT_MAX_EPISODES,
} from "#lib/series-import-manifest";
import type {
  SeriesImportFileProblem,
  SeriesImportProblem,
} from "#lib/series-import-manifest";

const FileProblemMessage = ({
  problem,
}: {
  problem: SeriesImportFileProblem;
}) => {
  switch (problem.code) {
    case "episodes_required": {
      return (
        <ClientMessage message="admin.series.import.validation.episodes_required" />
      );
    }

    case "episodes_too_many": {
      return (
        <ClientMessage
          message="admin.series.import.validation.episodes_too_many"
          values={{
            count: SERIES_IMPORT_MAX_EPISODES,
          }}
        />
      );
    }

    case "manifest_duplicated": {
      return (
        <ClientMessage message="admin.series.import.validation.manifest_duplicated" />
      );
    }

    case "manifest_invalid": {
      return (
        <ClientMessage message="admin.series.import.validation.manifest_invalid" />
      );
    }

    case "manifest_missing": {
      return (
        <ClientMessage message="admin.series.import.validation.manifest_missing" />
      );
    }

    case "manifest_too_large": {
      return (
        <ClientMessage message="admin.series.import.validation.manifest_too_large" />
      );
    }

    case "series_mismatch": {
      return (
        <ClientMessage message="admin.series.import.validation.series_mismatch" />
      );
    }

    case "series_required": {
      return (
        <ClientMessage message="admin.series.import.validation.series_required" />
      );
    }

    case "version_unsupported": {
      return (
        <ClientMessage message="admin.series.import.validation.version_unsupported" />
      );
    }

    case "zip_invalid": {
      return (
        <ClientMessage message="admin.series.import.validation.zip_invalid" />
      );
    }

    default: {
      return problem satisfies never;
    }
  }
};

/** One line of copy for a problem, whether the screen or the route found it. */
export const SeriesImportProblemMessage = ({
  problem,
}: {
  problem: SeriesImportProblem;
}) => {
  switch (problem.code) {
    case "episode_field_invalid": {
      return (
        <ClientMessage
          message="admin.series.import.validation.episode_field_invalid"
          values={{
            episode: problem.episode,
            field: problem.field,
          }}
        />
      );
    }

    case "episode_unknown_key": {
      return (
        <ClientMessage
          message="admin.series.import.validation.episode_unknown_key"
          values={{
            episode: problem.episode,
            key: problem.key,
          }}
        />
      );
    }

    case "page_duplicated": {
      return (
        <ClientMessage
          message="admin.series.import.validation.page_duplicated"
          values={{
            episode: problem.episode,
            path: problem.path,
          }}
        />
      );
    }

    case "page_missing": {
      return (
        <ClientMessage
          message="admin.series.import.validation.page_missing"
          values={{
            episode: problem.episode,
            path: problem.path,
          }}
        />
      );
    }

    case "page_not_image": {
      return (
        <ClientMessage
          message="admin.series.import.validation.page_not_image"
          values={{
            episode: problem.episode,
            path: problem.path,
          }}
        />
      );
    }

    case "page_too_large": {
      return (
        <ClientMessage
          message="admin.series.import.validation.page_too_large"
          values={{
            episode: problem.episode,
            path: problem.path,
          }}
        />
      );
    }

    case "page_unreadable": {
      return (
        <ClientMessage
          message="admin.series.import.validation.page_unreadable"
          values={{
            episode: problem.episode,
            path: problem.path,
          }}
        />
      );
    }

    case "pages_required": {
      return (
        <ClientMessage
          message="admin.series.import.validation.pages_required"
          values={{
            episode: problem.episode,
          }}
        />
      );
    }

    case "pages_too_many": {
      return (
        <ClientMessage
          message="admin.series.import.validation.pages_too_many"
          values={{
            count: SERIES_IMPORT_MAX_EPISODE_PAGES,
            episode: problem.episode,
          }}
        />
      );
    }

    case "scheduled_at_passed": {
      return (
        <ClientMessage
          message="admin.series.import.validation.scheduled_at_passed"
          values={{
            episode: problem.episode,
          }}
        />
      );
    }

    case "series_field_invalid": {
      return (
        <ClientMessage
          message="admin.series.import.validation.series_field_invalid"
          values={{
            field: problem.field,
          }}
        />
      );
    }

    case "series_unknown_key": {
      return (
        <ClientMessage
          message="admin.series.import.validation.series_unknown_key"
          values={{
            key: problem.key,
          }}
        />
      );
    }

    case "unknown_key": {
      return (
        <ClientMessage
          message="admin.series.import.validation.unknown_key"
          values={{
            key: problem.key,
          }}
        />
      );
    }

    default: {
      return <FileProblemMessage problem={problem} />;
    }
  }
};
