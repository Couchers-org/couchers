import { service } from "service";

/** The member's invite link: one they already have, or a new one. Friends who join with it count for Bridge Builder. */
export async function getInviteUrl(): Promise<string> {
  const { inviteCodesList } = await service.account.listInviteCodes();
  const active = inviteCodesList.find((inviteCode) => !inviteCode.disabled);
  if (active) return active.url;
  return (await service.account.createInviteCode()).url;
}
