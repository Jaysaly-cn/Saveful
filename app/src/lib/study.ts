import type { ReactNode, Ref } from 'react';
import type { Card } from './api';

export type StudyPick = {
  kind: 'frames' | 'objects' | 'settings';
  title: string;
  lines: { label: string; proof: string; original?: string }[];
};

// In-memory selections only. Unsaved names and the source guard never enter a plan or saved entry.
export type StudyDraft = StudyPick & {
  forSource?: string;
  uncheckedNames?: StudyPick['lines'];
};

export function studySource(card: Card) {
  return JSON.stringify([card.id, card.created_at, card.source_version]);
}

export function initialStudy(card: Card, kind: StudyPick['kind'], explicit?: StudyPick, draft?: StudyDraft) {
  if (explicit) return explicit;
  if (draft?.kind === kind && draft.forSource === studySource(card)) return draft;
}

export type StudyProps = {
  card: Card;
  initial?: StudyDraft;
  switcher?: ReactNode;
  backRef: Ref<() => void>;
  onChange: (draft: StudyDraft) => void;
  onClose: () => void;
  onSave: (pick: StudyPick) => void;
  onPlan: (pick: StudyPick) => void;
};
