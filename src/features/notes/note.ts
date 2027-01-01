export type Note = {
  id: string;
  text: string;
  dateKey: string;
  createdAt: number;
  folderId: string | null;
};

export type NoteFolder = { id: string; name: string };

export const emptyNoteError = 'Enter a note.';

export function noteParts(text: string) {
  const end = text.indexOf('\n');
  return end === -1 ? { title: text, body: '' } :
    { title: text.slice(0, end).replace(/\r$/, ''), body: text.slice(end + 1) };
}

export class NoteFolderError extends Error {
  readonly duplicate: boolean;

  constructor(message: string, duplicate = false) {
    super(message);
    this.duplicate = duplicate;
  }
}

export function normalizeFolderName(value: string) {
  const name = value.trim().normalize();
  if (!name) throw new NoteFolderError('Enter a folder name.');
  const nameKey = name.toLowerCase().normalize();
  if (nameKey === 'all notes' || nameKey === 'unfiled') {
    throw new NoteFolderError('Choose a name other than All notes or Unfiled.');
  }
  return { name, nameKey };
}
