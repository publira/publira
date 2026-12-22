import 'package:material_ui/material_ui.dart';
import 'package:publira/api/error_details.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/viewer/filled_button_on_black.dart';

/// The one-way reaction a reader can give after finishing an episode.
///
/// Its private state is read only for a signed-in reader. Guests still see the
/// public headcount carried by the episode detail and are sent to sign in.
///
/// The API refuses a rating from a reader credited on the episode, so the
/// author is not offered a press that would end in that refusal: the control
/// renders nothing once their state says so. It holds the space below it for
/// the same reason, so a withheld control leaves no gap where it would be.
///
/// A reader holding a staff role in the tenant is refused the same way, but is
/// told why in place of the control: an author knows the episode is theirs,
/// while a member of staff reads it as any reader would.
class EpisodeReactionControl extends StatefulWidget {
  const EpisodeReactionControl({
    super.key,
    required this.episode,
    this.uncreditedOffer,
  });

  final EpisodeItem episode;

  /// What is drawn below the control for a reader the episode does not credit.
  ///
  /// `GetEpisodeDetail` reports a credit only as what opens a priced episode,
  /// so the private state read here is what says so on a free one too, and the
  /// offer follows it rather than reading it a second time. A guest has no
  /// state to read and is shown the offer. A member is not shown it until
  /// their state has been read, nor when it could not be, because the API may
  /// refuse them; the control says when the read failed.
  final Widget? uncreditedOffer;

  @override
  State<EpisodeReactionControl> createState() => _EpisodeReactionControlState();
}

class _EpisodeReactionControlState extends State<EpisodeReactionControl> {
  EpisodeReaction? _reaction;
  Object? _error;
  var _loading = false;
  var _submitting = false;
  var _accessToken = '';
  var _started = false;
  var _requestGeneration = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final accessToken = AuthScope.of(context).accessToken;
    if (_started && accessToken == _accessToken) {
      return;
    }
    _started = true;
    _accessToken = accessToken;
    _requestGeneration++;
    _reaction = null;
    _error = null;
    if (accessToken.isNotEmpty) {
      _load();
    }
  }

  @override
  void didUpdateWidget(covariant EpisodeReactionControl oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.episode.id == widget.episode.id) {
      return;
    }
    _requestGeneration++;
    _reaction = null;
    _error = null;
    if (_accessToken.isNotEmpty) {
      _load();
    }
  }

  Future<void> _load() async {
    final request = _request();
    setState(() => _loading = true);
    try {
      final reaction = await CatalogScope.of(
        context,
      ).getEpisodeReaction(widget.episode.internalId);
      if (!_isCurrent(request)) {
        return;
      }
      setState(() => _reaction = reaction);
    } catch (error) {
      if (!_isCurrent(request)) {
        return;
      }
      setState(() => _error = error);
    } finally {
      if (_isCurrent(request)) {
        setState(() => _loading = false);
      }
    }
  }

  Future<void> _react() async {
    final request = _request();
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final reaction = await CatalogScope.of(
        context,
      ).reactToEpisode(widget.episode.internalId);
      if (!_isCurrent(request)) {
        return;
      }
      setState(() => _reaction = reaction);
    } catch (error) {
      if (!_isCurrent(request)) {
        return;
      }
      setState(() => _error = error);
    } finally {
      if (_isCurrent(request)) {
        setState(() => _submitting = false);
      }
    }
  }

  _ReactionRequest _request() => _ReactionRequest(
    generation: _requestGeneration,
    accessToken: _accessToken,
    episodeId: widget.episode.id,
  );

  bool _isCurrent(_ReactionRequest request) =>
      mounted &&
      request.generation == _requestGeneration &&
      request.accessToken == _accessToken &&
      request.episodeId == widget.episode.id;

  List<String> get _refusalReasons {
    final error = _error;
    return error is CatalogFailure ? error.reasons : const [];
  }

  @override
  Widget build(BuildContext context) {
    final control = _buildControl(context);
    final offer = widget.uncreditedOffer;
    final reaction = _reaction;
    final uncredited =
        !AuthScope.of(context).isSignedIn ||
        (reaction != null &&
            !reaction.readerCredited &&
            !_refusalReasons.contains(readerCreditedOnEpisodeReason));
    if (offer == null || !uncredited) {
      return control;
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [control, offer],
    );
  }

  Widget _buildControl(BuildContext context) {
    final messages = AppMessages.of(context);
    final signedIn = AuthScope.of(context).isSignedIn;
    final reaction = _reaction;
    if (signedIn && reaction != null && reaction.readerCredited) {
      return const SizedBox.shrink();
    }
    if (signedIn && reaction != null && reaction.readerIsStaff) {
      return Padding(
        key: const ValueKey('episode-reaction-reader-is-staff'),
        padding: const EdgeInsets.only(bottom: 24),
        child: AutospacedText(
          messages.viewerReactionReaderIsStaff,
          textAlign: TextAlign.center,
          // Set like the author's note on the same end panel.
          style: Theme.of(
            context,
          ).textTheme.bodyMedium?.copyWith(color: Colors.white70),
        ),
      );
    }
    final ratingCount = reaction?.ratingCount ?? widget.episode.ratingCount;
    final atMaximum =
        reaction != null &&
        reaction.score > 0 &&
        (!reaction.allowsMultiplePresses || reaction.score >= 5);
    // A press refused because the reader is credited on the episode, or holds
    // a staff role — linked or granted after the control was drawn — is
    // refused again on every press, and says so rather than asking for
    // another try.
    final error = _error;
    final reasons = _refusalReasons;
    final refusedAsCredited = reasons.contains(readerCreditedOnEpisodeReason);
    final refusedAsStaff = reasons.contains(readerIsTenantStaffReason);

    return Column(
      key: const ValueKey('episode-reaction'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!signedIn)
          OutlinedButton.icon(
            key: const ValueKey('episode-reaction-sign-in'),
            style: OutlinedButton.styleFrom(
              foregroundColor: Colors.white,
              side: const BorderSide(color: Colors.white24),
            ),
            onPressed: () => context.pushInTab(AppRoutes.signIn),
            icon: const Icon(Icons.favorite_border),
            label: AutospacedText(messages.viewerReactionSignIn),
          )
        else
          RetryHold(
            key: ObjectKey(error),
            wait: failureRetryAfter(error),
            builder: (context, held) => FilledButton.icon(
              key: const ValueKey('episode-reaction-press'),
              style: filledButtonOnBlack,
              onPressed:
                  held ||
                      _loading ||
                      _submitting ||
                      atMaximum ||
                      refusedAsCredited ||
                      refusedAsStaff
                  ? null
                  : _react,
              icon: Icon(
                reaction?.score == 0 || reaction == null
                    ? Icons.favorite_border
                    : Icons.favorite,
              ),
              label: AutospacedText(
                _submitting
                    ? messages.viewerReactionSubmitting
                    : reaction != null && reaction.allowsMultiplePresses
                    ? messages.viewerReactionScore(
                        score: messages.formatInteger(reaction.score),
                      )
                    : messages.viewerReactionPress,
              ),
            ),
          ),
        const SizedBox(height: 8),
        AutospacedText(
          key: const ValueKey('episode-reaction-count'),
          messages.viewerReactionCount(count: ratingCount),
          textAlign: TextAlign.center,
          style: Theme.of(
            context,
          ).textTheme.bodySmall?.copyWith(color: Colors.white70),
        ),
        if (error != null) ...[
          const SizedBox(height: 8),
          AutospacedText(
            key: const ValueKey('episode-reaction-error'),
            refusedAsCredited
                ? messages.viewerReactionReaderCredited
                : refusedAsStaff
                ? messages.viewerReactionReaderIsStaff
                : catalogFailureCopy(
                    messages,
                    error,
                    messages.viewerReactionFailed,
                  ),
            textAlign: TextAlign.center,
            // The theme's error colour is chosen against the theme's own
            // background, so the viewer's errors are set in white.
            style: const TextStyle(color: Colors.white),
          ),
        ],
        const SizedBox(height: 24),
      ],
    );
  }
}

class _ReactionRequest {
  const _ReactionRequest({
    required this.generation,
    required this.accessToken,
    required this.episodeId,
  });

  final int generation;
  final String accessToken;
  final String episodeId;
}
