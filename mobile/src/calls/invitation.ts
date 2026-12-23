import client from "../api/client";

export type Notice = {
  type: "incoming_call";
  userId: string;
  familyId: string;
  callId: string;
  expiresAt: number;
};
export type Invitation = Notice & {
  chatId: string;
  chatName: string;
  callerId: string;
  callerName: string;
};

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function parseNotice(raw?: string): Notice | undefined {
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    if (data?.type === "incoming_call" && Number.isSafeInteger(data.expiresAt) &&
        [data.userId, data.familyId, data.callId].every(id => typeof id === "string" && uuid.test(id))) return data;
  } catch { /* Устаревший вызов из предыдущего процесса. */ }
}

const callPath = (notice: Notice) => "/families/" + notice.familyId + "/calls/" + notice.callId;

export async function checkInvitation(notice: Notice): Promise<Invitation | undefined> {
  if (notice.expiresAt <= Date.now()) return;
  const { data } = await client.get<Invitation>(callPath(notice) + "/invitation", { timeout: 8000 });
  if (data?.type === notice.type && data.userId === notice.userId && data.familyId === notice.familyId
      && data.callId === notice.callId && data.expiresAt > Date.now() && notice.expiresAt > Date.now()
      && uuid.test(data.chatId) && uuid.test(data.callerId)) return data;
}

export async function declineCall({ invitation }: { invitation: string }) {
  // При смене аккаунта старое уведомление не должно отклонить звонок нового пользователя.
  const notice = parseNotice(invitation);
  if (!notice) return;
  try {
    if (await checkInvitation(notice)) {
      await client.post(callPath(notice) + "/decline", undefined, { timeout: 5000 });
    }
  } catch { /* На устройстве сигнал уже выключен. На сервере приглашение истекает само. */ }
}
