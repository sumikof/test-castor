// A fingerprint (DESIGN.md §6): the first 8 characters in mono, the full value in the title.
import { shortFingerprint } from '../scenario-lines';

export function Fingerprint({ value, className }: { value: string | null; className?: string }) {
  return (
    <code className={className ? `fingerprint ${className}` : 'fingerprint'} title={value ?? undefined}>
      {shortFingerprint(value)}
    </code>
  );
}
