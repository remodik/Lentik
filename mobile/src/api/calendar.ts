import client from "./client";

export interface CalendarEventInput {
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string | null;
  reminder_minutes: number | null;
}

export interface CalendarEvent extends CalendarEventInput {
  id: string;
  family_id: string;
  created_by: string | null;
  creator_name: string | null;
  color: string;
  created_at: string;
}

export const listEvents = (familyId: string, year: number, month: number, signal?: AbortSignal) =>
  client.get<CalendarEvent[]>(`/families/${familyId}/calendar`, {
    params: { year, month },
    signal,
  });

export const createEvent = (familyId: string, payload: CalendarEventInput) =>
  client.post<CalendarEvent>(`/families/${familyId}/calendar`, payload);

export const updateEvent = (familyId: string, eventId: string, changes: Partial<CalendarEventInput>) =>
  client.patch<CalendarEvent>(`/families/${familyId}/calendar/${eventId}`, changes);

export const deleteEvent = (familyId: string, eventId: string) =>
  client.delete<void>(`/families/${familyId}/calendar/${eventId}`);
