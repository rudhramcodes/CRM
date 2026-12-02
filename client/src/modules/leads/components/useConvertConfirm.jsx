import { useState } from 'react';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';

// Asks before a lead is won: the server activates its client and emails the customer, which can't be unsent.
// Returns [ask(lead, run), dialog]; render the dialog. It closes before `run`, so `run` may navigate.
export default function useConvertConfirm() {
  const [pending, setPending] = useState(null);
  const lead = pending?.lead;
  const id = lead?.clientId || lead?.convertedToClient?.clientId;
  const dialog = (
    <ConfirmDialog
      open={!!pending}
      onClose={() => setPending(null)}
      onConfirm={() => {
        const { run } = pending;
        setPending(null);
        run();
      }}
      title={`Convert ${lead?.name || 'this lead'} to a client?`}
      message={`This makes ${id ? `client ${id}` : 'their client record'} active and emails ${lead?.email || 'them'} a welcome message. The email can't be unsent.`}
      confirmLabel="Convert"
      variant="primary"
    />
  );
  return [(nextLead, run) => setPending({ lead: nextLead, run }), dialog];
}
