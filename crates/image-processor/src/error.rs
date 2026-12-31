use buffa::MessageName;
use connectrpc::{ConnectError, ErrorCode, ErrorDetail};
use connectrpc_types::google::rpc::ErrorInfo;
use publira_image_codec::{Error, Limit, RENDITION_POLICY_VERSION};

/// The domain `publira server` scopes its own reasons with.
const DOMAIN: &str = "publira";

/// Why a request got no image, as the files in `proto/publira/image/v1/` tell
/// the caller.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Refusal {
    pub(crate) code: ErrorCode,
    pub(crate) reason: Option<&'static str>,
    pub(crate) message: String,
}

impl Refusal {
    fn new(code: ErrorCode, reason: Option<&'static str>, message: impl Into<String>) -> Self {
        Self {
            code,
            reason,
            message: message.into(),
        }
    }

    pub(crate) fn invalid_argument(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidArgument, None, message)
    }

    pub(crate) fn image_too_large(message: impl Into<String>) -> Self {
        Self::new(
            ErrorCode::ResourceExhausted,
            Some("IMAGE_TOO_LARGE"),
            message,
        )
    }

    pub(crate) fn policy_version_mismatch() -> Self {
        Self::new(
            ErrorCode::FailedPrecondition,
            Some("POLICY_VERSION_MISMATCH"),
            format!(
                "the service makes renditions by version {RENDITION_POLICY_VERSION} of its policy"
            ),
        )
    }

    pub(crate) fn overloaded() -> Self {
        Self::new(
            ErrorCode::Unavailable,
            Some("OVERLOADED"),
            "every conversion slot and every place in the queue is taken",
        )
    }

    pub(crate) fn shutting_down() -> Self {
        Self::new(
            ErrorCode::Unavailable,
            Some("SHUTTING_DOWN"),
            "the service is stopping",
        )
    }

    pub(crate) fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, None, message)
    }
}

impl From<Error> for Refusal {
    fn from(error: Error) -> Self {
        let (code, reason) = match &error {
            Error::UnsupportedFormat { .. } => {
                (ErrorCode::InvalidArgument, Some("UNSUPPORTED_FORMAT"))
            }
            Error::UnsupportedConversion { .. }
            | Error::Unrepresentable { .. }
            | Error::NoFullRendition { .. } => {
                (ErrorCode::InvalidArgument, Some("UNSUPPORTED_CONVERSION"))
            }
            Error::UnsupportedFeature { .. } => {
                (ErrorCode::InvalidArgument, Some("UNSUPPORTED_FEATURE"))
            }
            Error::Animated { .. } => (ErrorCode::InvalidArgument, Some("ANIMATED_IMAGE")),
            Error::DeliverAsStored { .. } => {
                (ErrorCode::InvalidArgument, Some("DELIVER_AS_STORED"))
            }
            Error::Malformed { .. } => (ErrorCode::InvalidArgument, Some("MALFORMED_IMAGE")),
            Error::InvalidCrop { .. } => (ErrorCode::InvalidArgument, Some("INVALID_CROP")),
            Error::LimitExceeded {
                limit: Limit::OutputBytes,
                ..
            }
            | Error::UnencodableSize { .. } => (ErrorCode::ResourceExhausted, None),
            Error::LimitExceeded { .. } => return Self::image_too_large(error.to_string()),
            // `Processing`, and what a later codec adds without a code here.
            _ => (ErrorCode::Internal, None),
        };
        Self::new(code, reason, error.to_string())
    }
}

impl From<Refusal> for ConnectError {
    fn from(refusal: Refusal) -> Self {
        let error = Self::new(refusal.code, refusal.message);
        let Some(reason) = refusal.reason else {
            return error;
        };
        let info = ErrorInfo {
            reason: reason.into(),
            domain: DOMAIN.into(),
            ..Default::default()
        };
        error.with_detail(ErrorDetail::from_message(ErrorInfo::FULL_NAME, &info))
    }
}
