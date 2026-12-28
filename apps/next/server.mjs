import { createServer } from 'node:http';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseMarkdown, encodeMarkdown } from '@djibb/protocol/list/markdown';

const here = fileURLToPath(new URL('.', import.meta.url));
const sample = readFileSync(here + 'cabin.md', 'utf8');

function flatten(children, path = []) {
    return children.flatMap(child => child.kind === 'group'
        ? flatten(child.children, [...path, child.name])
        : [{ path, item: child }]);
}

function run(rows, action) {
    const items = rows.map(({ item: { quantity: { value, target_value } } }) => {
        if (![value, target_value].every(Number.isFinite)) throw Error('Invalid quantity');
        return { value, target_value };
    });
    return JSON.parse(execFileSync(here + 'core', {
        input: JSON.stringify({ items, action }), timeout: 2000
    }));
}

export function host(file = here + 'state.json') {
    let state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8'))
        : { list: parseMarkdown(sample), history: [] };
    const listeners = new Set();
    function project(data, action = 'read', previousIndex) {
        const rows = flatten(data.list.children);
        if (!rows.length) throw Error('Add at least one checklist item.');
        const { index, remaining, changed_value } = run(rows, action);
        if (previousIndex !== undefined) {
            const quantity = rows[previousIndex].item.quantity;
            data.history.push([previousIndex, quantity.value]);
            quantity.value = changed_value;
        }
        const current = rows[index];
        return { revision: randomUUID(), title: data.list.name || 'My list',
            total: rows.length, index, remaining, canUndo: !!data.history.length,
            path: current?.path, item: current?.item, markdown: encodeMarkdown(data.list) };
    }
    let view = project(state);

    function apply({ action, revision, markdown }) {
        if (revision !== view.revision) return 409;
        const next = structuredClone(state);
        let index;
        switch (action) {
            case 'load':
                if (typeof markdown !== 'string') return 400;
                next.list = parseMarkdown(markdown);
                next.history = [];
                break;
            case 'undo': {
                if (!view.canUndo) return 400;
                const [i, value] = next.history.pop();
                flatten(next.list.children)[i].item.quantity.value = value;
                break;
            }
            case 'plus':
            case 'minus':
            case 'done':
                if (!view.item) return 400;
                if (action !== 'done' && view.item.quantity.unit === 'boolean') return 400;
                index = view.index;
                break;
            default: return 400;
        }
        const updated = project(next, action, index);
        writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
        renameSync(file + '.tmp', file);
        state = next;
        view = updated;
        for (const send of listeners) send();
        return 200;
    }

    return createServer(async (req, res) => {
        const local = '127.0.0.1:' + req.socket.localPort;
        if (req.headers.host !== local || (req.headers.origin && req.headers.origin !== 'http://' + local))
            return res.writeHead(403).end();
        res.setHeader('Cache-Control', 'no-store');
        if (req.url === '/events' && req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            const send = () => res.write('data: ' + JSON.stringify(view) + '\n\n');
            listeners.add(send);
            send();
            res.on('close', () => listeners.delete(send));
            return;
        }
        if (req.url === '/view') {
            let status = 200;
            if (req.method === 'POST') {
                if (req.headers['content-type'] !== 'application/json') return res.writeHead(415).end();
                try {
                    let body = '';
                    req.setEncoding('utf8');
                    for await (const chunk of req) {
                        body += chunk;
                        if (body.length > 65536) return res.writeHead(413).end();
                    }
                    status = apply(JSON.parse(body));
                } catch { status = 400; }
            }
            return res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(view));
        }
        const asset = new Map([['/', ['index.html', 'text/html']], ['/scene.js', ['scene.js', 'text/javascript']] ]).get(req.url);
        if (!asset) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' }).end(readFileSync(here + asset[0]));
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const port = Number(process.env.PORT || 4368);
    host().listen(port, '127.0.0.1', () => console.log('Next is at http://127.0.0.1:' + port));
}
