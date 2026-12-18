import { expect } from "@playwright/test";

import { MAILPIT_BASE_URL } from "./urls";

/**
 * Reading the mail the stack sent, through Mailpit's HTTP API.
 *
 * Every confirmation token the API mails is stored as a hash, so the message is
 * the only place the token itself exists. A spec that has to finish one of
 * those round trips waits for the message here and takes the token out of the
 * link in it.
 *
 * The sink is shared by every worker, so the functions below take a recipient
 * address: a suite owns its addresses the way it owns its seeded account, and
 * never reads another suite's mail.
 */

/** A message as Mailpit's list endpoint returns it. Its JSON is PascalCase. */
interface MailpitSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[] | null;
}

/** The same message with its decoded bodies, from the single-message endpoint. */
interface MailpitMessage extends MailpitSummary {
  Text: string;
}

export interface Message {
  id: string;
  subject: string;
  text: string;
}

/**
 * Mailpit prunes to 500 stored messages by default, so a page this size holds
 * every message that can exist for one recipient and no other page has to be
 * fetched.
 */
const MESSAGE_PAGE_LIMIT = 500;
const DEFAULT_TIMEOUT_MS = 20_000;

const mailpitRequest = async (
  path: string,
  init?: RequestInit
): Promise<Response> => {
  const response = await fetch(`${MAILPIT_BASE_URL}${path}`, init);

  if (!response.ok) {
    throw new Error(
      `mailpit ${init?.method ?? "GET"} ${path} failed with ${response.status}`
    );
  }

  return response;
};

const mailpitJson = async <T>(path: string): Promise<T> => {
  const response = await mailpitRequest(path);

  // SAFETY: each caller names as `T` the body Mailpit documents for the
  // endpoint at `path`.
  return (await response.json()) as T;
};

/**
 * Newest first, as Mailpit orders them.
 *
 * The recipient goes into the search query rather than into a filter over the
 * whole mailbox, so the page size bounds one address's mail instead of every
 * worker's. `to:` matches the header rather than the address exactly, so the
 * exact comparison stays here.
 */
const summariesTo = async (recipient: string): Promise<MailpitSummary[]> => {
  const wanted = recipient.trim().toLowerCase();

  const query = new URLSearchParams({
    limit: String(MESSAGE_PAGE_LIMIT),
    query: `to:"${wanted}"`,
  });

  const { messages } = await mailpitJson<{ messages: MailpitSummary[] }>(
    `/api/v1/search?${query.toString()}`
  );

  return messages.filter((message) =>
    (message.To ?? []).some(
      (address) => address.Address.toLowerCase() === wanted
    )
  );
};

/**
 * Delete what is already addressed to `recipient`.
 *
 * A suite that sends to the same address twice would otherwise read the first
 * message back as the second one's and confirm a token that is no longer live.
 */
export const clearMessagesTo = async (recipient: string): Promise<void> => {
  const summaries = await summariesTo(recipient);

  if (summaries.length === 0) {
    return;
  }

  await mailpitRequest("/api/v1/messages", {
    body: JSON.stringify({ IDs: summaries.map((summary) => summary.ID) }),
    headers: { "content-type": "application/json" },
    method: "DELETE",
  });
};

/**
 * How much mail addressed to `recipient` has arrived so far.
 *
 * Mail is sent by `publira worker` from the outbox after the RPC that asked for
 * it has answered, so a zero read right after the response only says nothing
 * has arrived yet. It means "nothing was sent" once `waitForWorker` from
 * `./outbox` has returned for a checkpoint taken before the request.
 */
export const countArrivedMessagesTo = async (
  recipient: string
): Promise<number> => {
  const summaries = await summariesTo(recipient);

  return summaries.length;
};

const messageById = async (id: string): Promise<Message> => {
  const message = await mailpitJson<MailpitMessage>(`/api/v1/message/${id}`);

  return { id: message.ID, subject: message.Subject, text: message.Text };
};

/**
 * The newest message addressed to `recipient` that `matches` accepts, waiting
 * until one arrives.
 *
 * A step that completes a flow can mail the same address again — a finished
 * reset sends a "password changed" notice — so a spec that goes back to an
 * earlier message picks it by what it is rather than by being the newest.
 */
export const waitForMessageTo = async (
  recipient: string,
  matches: (message: Message) => boolean = () => true,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Message> => {
  let found: Message | undefined;

  // expect.poll owns the interval and the deadline, so mail that never arrives
  // fails here — naming the address — instead of at an assertion further down.
  // A message deleted between the list and the read fails one attempt, and the
  // next attempt lists the mailbox again.
  await expect
    .poll(
      async () => {
        const summaries = await summariesTo(recipient);

        const messages = await Promise.all(
          summaries.map((summary) => messageById(summary.ID))
        );

        found = messages.find(matches);

        return found !== undefined;
      },
      {
        message: `no matching message arrived for ${recipient}`,
        timeout: timeoutMs,
      }
    )
    .toBe(true);

  if (!found) {
    throw new Error(`no matching message arrived for ${recipient}`);
  }

  return found;
};

const LINK_PATTERN = /https?:\/\/\S+/gu;

/** Whether `message` carries a link whose path is `pathname`. */
export const carriesLink = (message: Message, pathname: string): boolean =>
  [...message.text.matchAll(LINK_PATTERN)].some(
    ([link]) => new URL(link).pathname === pathname
  );

/**
 * The first link in `message` whose path is `pathname`, exactly as mailed.
 *
 * The API builds it on the tenant's domain and the stack's edge, so a suite
 * whose base URL is that edge can open it as it is.
 */
export const linkFrom = (message: Message, pathname: string): string => {
  for (const [link] of message.text.matchAll(LINK_PATTERN)) {
    if (new URL(link).pathname === pathname) {
      return link;
    }
  }

  throw new Error(`no ${pathname} link in "${message.subject}"`);
};

/**
 * The `token` query value of the first link in `message` whose path is
 * `pathname`.
 *
 * Matching the path rather than the whole URL keeps this independent of the
 * origin the API builds the link on.
 */
export const tokenFromLink = (message: Message, pathname: string): string => {
  for (const [link] of message.text.matchAll(LINK_PATTERN)) {
    const url = new URL(link);

    if (url.pathname !== pathname) {
      continue;
    }

    const token = url.searchParams.get("token");

    if (token) {
      return token;
    }
  }

  throw new Error(`no ${pathname} link with a token in "${message.subject}"`);
};
