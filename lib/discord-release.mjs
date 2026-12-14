/** Upload ceiling for a webhook on a server with no boost level. */
export const ATTACHMENT_LIMIT = 10 * 1024 * 1024;

const DESCRIPTION_LIMIT = 4096;
const NOTES_BUDGET = 3800;

function trimNotes(notes, releaseUrl) {
    const text = notes.trim();
    if (text.length <= NOTES_BUDGET) {
        return text;
    }

    const cut = text.slice(0, NOTES_BUDGET);
    const lastBreak = cut.lastIndexOf('\n');
    const kept = (lastBreak > 0 ? cut.slice(0, lastBreak) : cut).trimEnd();
    const more = releaseUrl ? `[Read the full changelog](${releaseUrl})` : '...';

    return `${kept}\n\n${more}`;
}

function workshopField(spec) {
    const items = (Array.isArray(spec) ? spec : String(spec).split(',')).map((item) => item.trim()).filter(Boolean);
    if (items.length === 0) {
        return null;
    }

    const links = items.map((item) => {
        const [label, id] = item.includes('=') ? item.split('=').map((part) => part.trim()) : ['Workshop page', item];
        return `[${label}](https://steamcommunity.com/sharedfiles/filedetails/?id=${id})`;
    });

    return { name: 'Steam Workshop', value: links.join('\n'), inline: true };
}

export function buildReleasePayload({ modName, tag, releaseUrl, workshopId, roleIds = [], notes = '', color = 0x5865f2, timestamp, releaseField = true }) {
    const roles = (Array.isArray(roleIds) ? roleIds : String(roleIds).split(',')).map((id) => id.trim()).filter(Boolean);
    for (const [key, value] of Object.entries({ modName, tag })) {
        if (!value) {
            throw new Error(`discord-release: ${key} is required`);
        }
    }

    const fields = releaseUrl && releaseField ? [{ name: 'GitHub release', value: `[Release notes](${releaseUrl})`, inline: true }] : [];
    const workshop = workshopId ? workshopField(workshopId) : null;
    if (workshop) {
        fields.unshift(workshop);
    }

    const description = trimNotes(notes, releaseUrl);
    if (description.length > DESCRIPTION_LIMIT) {
        throw new Error('discord-release: description exceeded the embed limit');
    }

    return {
        content: roles.map((id) => `<@&${id}>`).join(' '),
        allowed_mentions: { parse: [], roles },
        embeds: [
            {
                title: `${modName} ${tag}`.slice(0, 256),
                ...(releaseUrl ? { url: releaseUrl } : {}),
                description,
                color,
                fields,
                timestamp: timestamp ?? new Date().toISOString(),
            },
        ],
    };
}

function attachmentBody(files) {
    const form = new FormData();
    const attachments = files.map(({ name }, index) => ({ id: index, filename: name }));
    form.append('payload_json', JSON.stringify({ attachments }));
    for (const [index, { name, data }] of files.entries()) {
        form.append(`files[${index}]`, new Blob([data]), name);
    }

    return form;
}

async function post(webhookUrl, request, fetchImpl) {
    const response = await fetchImpl(webhookUrl, request);

    if (!response.ok) {
        throw new Error(`discord-release: webhook returned ${response.status} ${await response.text()}`);
    }
}

/** Files go in a second message: discord renders an attachment above the embed of the message carrying it. */
export async function postRelease(webhookUrl, payload, fetchImpl = fetch, files = []) {
    await post(
        webhookUrl,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
        fetchImpl,
    );

    if (files.length) {
        await post(webhookUrl, { method: 'POST', body: attachmentBody(files) }, fetchImpl);
    }
}
