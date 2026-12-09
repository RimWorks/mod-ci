#!/usr/bin/env node
import { parseArgs } from 'node:util';

import { carriedNotes, githubClient } from '../lib/unpublished-notes.mjs';

const { values } = parseArgs({
  options: {
    tag: { type: 'string' },
    channel: { type: 'string' },
    carry: { type: 'string', default: 'true' },
    'max-bytes': { type: 'string', default: '' },
  },
});

if (!values.tag || !values.channel) {
  process.stderr.write(
    'usage: release-notes --tag <tag> --channel <steam|discord> [--carry false] [--max-bytes <n>]\n',
  );
  process.exit(2);
}

const notes = await carriedNotes({
  tag: values.tag,
  channel: values.channel,
  github: githubClient(),
  carry: values.carry !== 'false',
  maxBytes: values['max-bytes'] ? Number(values['max-bytes']) : Infinity,
  warn: (message) => console.warn(`::warning::release-notes: ${message}`),
});

process.stdout.write(notes);
