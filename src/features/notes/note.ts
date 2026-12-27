export type Note = {
  id: string;
  text: string;
  dateKey: string;
  createdAt: number;
  folderId: string | null;
};

export type NoteFolder = { id: string; name: string };

export const emptyNoteError = 'Enter a note.';

export class NoteFolderError extends Error {}

export function normalizeFolderName(value: string) {
  const name = value.trim().normalize();
  if (!name) throw new NoteFolderError('Enter a folder name.');
  const nameKey = name.toLowerCase().normalize();
  if (nameKey === 'all notes' || nameKey === 'unfiled') {
    throw new NoteFolderError('Choose a name other than All notes or Unfiled.');
  }
  return { name, nameKey };
}
