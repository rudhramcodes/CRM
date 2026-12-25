import * as z from 'zod/v4';
import { CrmError } from './crm.js';

const BRANDS = ['panigrahna', 'aghori', 'house_of_joggi', 'damrru', 'tandavs', 'kapaalik', 'kalyannam'];
const SOURCES = ['google_ads', 'referral', 'instagram', 'linkedin', 'website', 'email', 'call', 'other'];
const STATUSES = ['new', 'contacted', 'meeting_scheduled', 'proposal_sent', 'won', 'lost'];

const id = (what) =>
  z.string().regex(/^[0-9a-f]{24}$/i, `Use the 24-character "id" of the ${what}`).describe(`The "id" of the ${what}`);
const brand = z.enum(BRANDS).describe('The venture');
const followUpDate = z.iso
  .datetime({ offset: true })
  .describe('Follow-up date and time with its offset. The team works in India, e.g. 2027-01-05T11:00:00+05:30');
const paging = {
  page: z.number().int().min(1).default(1),
  limit: z.number().int().min(1).max(25).default(10).describe('Results per page, 25 at most'),
};

// Only what an answer needs. GST, PAN and address stay in the CRM.
const toClient = (c) => ({
  id: c._id,
  clientId: c.clientId,
  companyName: c.companyName,
  contactPerson: c.contactPerson,
  email: c.email,
  phone: c.phone,
  brand: c.brand,
  status: c.status,
  createdAt: c.createdAt,
});

const toLead = (l) => ({
  id: l._id,
  clientId: l.clientId,
  name: l.name,
  company: l.company,
  email: l.email,
  phone: l.phone,
  brand: l.brand,
  source: l.source,
  status: l.status,
  lostReason: l.lostReason,
  followUpDate: l.followUpDate,
  assignedTo: l.assignedTo?.name,
  latestNote: l.notes?.at(-1)?.text,
  createdAt: l.createdAt,
});

const toPage = ({ page, pages, total }) => ({ page, pages, total });

export function registerTools(server, { crm, leadOwnerEmail, caller }) {
  const tool = (name, config, run) =>
    server.registerTool(name, config, async (args) => {
      // Who, what and which record: never names, emails, phones or notes.
      const logWrite = (result, recordId = null) => {
        if (config.annotations.readOnlyHint) return;
        console.log(JSON.stringify({ time: new Date().toISOString(), caller, tool: name, recordId, result }));
      };
      try {
        const output = await run(args);
        logWrite('ok', output.id);
        return { content: [{ type: 'text', text: JSON.stringify(output) }] };
      } catch (err) {
        logWrite('failed', args.id);
        if (!(err instanceof CrmError)) console.error(`${name} failed:`, err);
        const text = err instanceof CrmError ? err.message : 'Something went wrong in the CRM MCP server.';
        return { content: [{ type: 'text', text }], isError: true };
      }
    });

  // Looked up for each new lead, so a deactivated owner is noticed at once.
  const findLeadOwner = async () => {
    const { data } = await crm('GET', '/users', { query: { search: leadOwnerEmail, limit: 100 } });
    const owner = data.users.find(
      (u) => u.email.toLowerCase() === leadOwnerEmail.toLowerCase() && u.isActive !== false && u.role !== 'client',
    );
    if (!owner) throw new CrmError("The lead wasn't created: the default lead owner has no active CRM account.");
    return owner;
  };

  tool(
    'search_clients',
    {
      title: 'Search clients',
      description:
        'Find clients in the CRM, newest first. Every lead also has a client record, which stays inactive until ' +
        'the lead is won: use status "active" for real clients. Search does not cover phone numbers.',
      inputSchema: z.strictObject({
        search: z
          .string().trim().min(1).max(200).optional()
          .describe('Part of a client ID, company name, contact person or email'),
        status: z.enum(['active', 'inactive']).optional(),
        brand: brand.optional(),
        ...paging,
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (query) => {
      const { data, pagination } = await crm('GET', '/clients', { query });
      return { clients: data.map(toClient), ...toPage(pagination) };
    },
  );

  tool(
    'get_client',
    {
      title: 'Get a client',
      description: 'Open one client: contact details, the lead they came from and their 5 latest notes.',
      inputSchema: z.strictObject({ id: id('client, from search_clients') }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      const { client } = (await crm('GET', `/clients/${args.id}`)).data;
      const lead = client.convertedFrom;
      return {
        ...toClient(client),
        lead: lead && { id: lead._id, name: lead.name, source: lead.source, status: lead.status },
        latestNotes: client.notes
          .slice(-5)
          .reverse()
          .map((n) => ({ text: n.text, by: n.createdBy?.name, at: n.createdAt })),
      };
    },
  );

  tool(
    'list_leads',
    {
      title: 'List leads',
      description:
        'List or search leads, newest first, with status, owner, follow-up date and latest note. ' +
        'The CRM cannot filter by follow-up date: to find due follow-ups, read the pages and compare the dates.',
      inputSchema: z.strictObject({
        search: z
          .string().trim().min(1).max(200).optional()
          .describe('Part of a name, email, company, phone number or client ID'),
        status: z.enum(STATUSES).optional(),
        brand: brand.optional(),
        source: z.enum(SOURCES).optional(),
        ...paging,
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (query) => {
      const { data, pagination } = await crm('GET', '/leads', { query });
      return { leads: data.map(toLead), ...toPage(pagination) };
    },
  );

  tool(
    'create_lead',
    {
      title: 'Create a lead',
      description:
        'Add one new lead. It also creates an inactive client record, emails the admins and team leads, and ' +
        'notifies staff, so confirm the details with the user first and never invent an email or phone number. ' +
        'Refused if the venture already has a lead with this email or phone.',
      inputSchema: z.strictObject({
        name: z.string().trim().min(2).max(200),
        email: z.email(),
        phone: z.string().trim().min(5).max(30).describe('Indian unless it starts with + and a country code'),
        brand,
        company: z.string().trim().min(1).max(200).optional(),
        source: z.enum(SOURCES).optional().describe('Where the lead came from; "other" if left out'),
        note: z.string().trim().min(1).max(2000).optional(),
        followUpDate: followUpDate.optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ note, ...lead }) => {
      const owner = await findLeadOwner();
      const { data } = await crm('POST', '/leads', {
        body: { ...lead, assignedTo: owner._id, ...(note && { notes: [{ text: note }] }) },
      });
      return { ...toLead(data.lead), assignedTo: owner.name };
    },
  );

  tool(
    'update_lead_status',
    {
      title: 'Update a lead status',
      description:
        'Move one lead to another stage, and optionally set its next follow-up. A new lead must be contacted ' +
        'before it can be lost. "won" is not available here because it cannot be undone and emails the client: ' +
        'ask the user to do that in the CRM.',
      inputSchema: z
        .strictObject({
          id: id('lead, from list_leads'),
          status: z.enum(STATUSES.filter((s) => s !== 'won')),
          lostReason: z.string().trim().min(1).max(500).optional().describe('Required for "lost", and only for it'),
          followUpDate: followUpDate.optional(),
        })
        .refine((v) => (v.status === 'lost') === !!v.lostReason, {
          path: ['lostReason'],
          message: 'Give a reason when the status is "lost", and only then',
        }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ id: leadId, ...changes }) => {
      const { data } = await crm('PATCH', `/leads/${leadId}`, { body: changes });
      return toLead(data.lead);
    },
  );
}
