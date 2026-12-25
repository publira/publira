import { forwardMailEventWebhook } from "#lib/mail-event-webhook";

/** The endpoint the provider behind the platform's relay posts its reports to. */
export const POST = async (
  request: Request,
  { params }: RouteContext<"/api/v1/webhook/mail-events/[provider]">
) => {
  const { provider } = await params;

  return forwardMailEventWebhook(request, provider);
};
