import client from "./client";

interface NoteInput {
  title: string;
  content: string;
  is_personal: boolean;
}

export interface Note extends NoteInput {
  id: string;
  family_id: string | null;
  author_id: string | null;
  created_at: string;
  updated_at: string;
}

export const listNotes = (familyId: string, signal?: AbortSignal) =>
  client.get<Note[]>(`/families/${familyId}/notes`, { signal });

export const createNote = (familyId: string, payload: NoteInput) =>
  client.post<Note>(`/families/${familyId}/notes`, payload);

export const updateNote = (noteId: string, payload: Partial<NoteInput>) =>
  client.patch<Note>(`/notes/${noteId}`, payload);

export const deleteNote = (noteId: string) => client.delete<void>(`/notes/${noteId}`);
