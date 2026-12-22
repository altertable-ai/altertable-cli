import { describe, expect, test } from 'bun:test';

import { renderTreeText } from '@/ui/renderers/terminal.ts';

describe('tree layout', () => {
  test('renders nested tree branches', () => {
    expect(
      renderTreeText({
        title: 'Catalog',
        children: [
          {
            label: 'main',
            children: [
              { label: 'users' },
              { label: 'events', children: [{ label: 'id' }] },
            ],
          },
          { label: 'scratch' },
        ],
      })
    ).toBe(
      [
        'Catalog',
        '├── main',
        '│   ├── users',
        '│   └── events',
        '│       └── id',
        '└── scratch',
      ].join('\n')
    );
  });

  test('renders empty root and empty children labels', () => {
    expect(
      renderTreeText({
        children: [{ label: 'main', emptyLabel: '<no table>' }],
        emptyLabel: '<no schema>',
      })
    ).toBe(['└── main', '    └── <no table>'].join('\n'));

    expect(renderTreeText({ children: [], emptyLabel: '<no schema>' })).toBe(
      '└── <no schema>'
    );
  });
});
