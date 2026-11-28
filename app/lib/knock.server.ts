// PROTOTYPE (wayfinder: "Prototype the Notification feed in Cadence").
// Throwaway: lives on the prototype/notification-feed branch, never merged.
import Knock from "@knocklabs/node";
import { signUserToken } from "@knocklabs/node/lib/tokenSigner";

export type KnockClientConfig = {
  publicKey: string;
  feedChannelId: string;
  userToken: string;
};

// Everything the browser needs to load one user's feed. Null when the Knock
// env vars aren't set or nobody is logged in, so the app still renders.
export async function getKnockClientConfig(
  userId: number | null
): Promise<KnockClientConfig | null> {
  const publicKey = process.env.KNOCK_PUBLIC_API_KEY;
  const feedChannelId = process.env.KNOCK_FEED_CHANNEL_ID;
  if (!userId || !publicKey || !feedChannelId) return null;
  // Enhanced security: a short-lived RS256 token signed here, no network call.
  const userToken = await signUserToken(String(userId), {
    expiresInSeconds: 3600,
  });
  return { publicKey, feedChannelId, userToken };
}

// Sends the sample workflow to one user through the real API, which proves the
// committed workflow (not just the dashboard test runner) delivers.
export async function triggerSampleNotification(userId: number) {
  const apiKey = process.env.KNOCK_API_KEY;
  const workflowKey = process.env.KNOCK_SAMPLE_WORKFLOW_KEY;
  if (!apiKey || !workflowKey) {
    throw new Error("KNOCK_API_KEY / KNOCK_SAMPLE_WORKFLOW_KEY not set");
  }
  const knock = new Knock({ apiKey });
  return knock.workflows.trigger(workflowKey, {
    recipients: [String(userId)],
    data: {},
  });
}
