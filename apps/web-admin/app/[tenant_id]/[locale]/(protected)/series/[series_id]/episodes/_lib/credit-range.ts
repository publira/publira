/**
 * The bound `BulkEditEpisodeCredits` enforces: every named episode stays
 * locked until the transaction commits, so one correction cannot hold a
 * whole series. The console refuses a wider selection before the RPC would.
 */
export const MAX_BULK_EPISODE_CREDIT_EPISODES = 1000;
