// Adapt djibb's content encoding to the small input that next.blood needs.
import { readFileSync } from 'node:fs';
import { parseMarkdown } from '@djibb/protocol/list/markdown';

function rows(children, path = []) {
    return children.flatMap(child => {
        const names = [...path, child.name];
        return child.kind === 'group'
            ? rows(child.children, names)
            : [{ name: names.join(' → '), ...child.quantity }];
    });
}

const list = parseMarkdown(readFileSync(0, 'utf8'));
console.log(JSON.stringify(rows(list.children)));
