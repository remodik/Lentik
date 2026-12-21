import client from "./client";

interface CalendarEventInput {
  title: string;
  description: string | null;
  starts_at: string;
}

export interface CalendarEvent extends CalendarEventInput {
  id: string;
  family_id: string;
  created_by: string | null;
  creator_name: string | null;
  ends_at: string | null;
  color: string;
  reminder_minutes: number | null;
  created_at: string;
}

export const listEvents = (familyId: string, year: number, month: number, signal?: AbortSignal) =>
  client.get<CalendarEvent[]>(`/families/${familyId}/calendar`, {
    params: { year, month },
    signal,
  });

export const createEvent = (familyId: string, payload: CalendarEventInput) =>
  client.post<CalendarEvent>(`/families/${familyId}/calendar`, payload);

export const deleteEvent = (familyId: string, eventId: string) =>
  client.delete<void>(`/families/${familyId}/calendar/${eventId}`);
