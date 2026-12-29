// Argus port: external push delivery is excluded. Local browser
// notifications (browser-notifications.ts) cover completion alerts.
export async function setupPushSubscription(_locale?: string): Promise<boolean> {
  return true;
}
export async function disablePushSubscription(): Promise<void> {
  return undefined;
}
