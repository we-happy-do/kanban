import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

describe('ESLint 指导性架构禁令', () => {
  const eslint = new ESLint();

  async function lintSnippet(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath });
    return result.messages;
  }

  it('blocks_banned_ui_and_css_in_js_libraries_across_src', async () => {
    const msgs = await lintSnippet("import { Button } from 'antd';\nexport const x = Button;\n", 'src/ui/demo.tsx');
    expect(msgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/components/ui/*'))).toBe(
      true,
    );

    const styledMsgs = await lintSnippet(
      "import styled from 'styled-components';\nexport const s = styled;\n",
      'src/server/demo.ts',
    );
    expect(styledMsgs.some((m) => m.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('blocks_db_and_pg_imports_in_app_ui_components_even_with_css_rule_active', async () => {
    const appMsgs = await lintSnippet("import { db } from '@/server/db';\nexport const q = db;\n", 'src/app/demo.ts');
    expect(appMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/server/*'))).toBe(true);

    const uiPgMsgs = await lintSnippet("import { Pool } from 'pg';\nexport const p = Pool;\n", 'src/ui/demo.ts');
    expect(uiPgMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('src/server/*'))).toBe(true);
  });

  it('blocks_scattered_css_imports_outside_app_layout', async () => {
    const uiCssMsgs = await lintSnippet("import './demo.css';\nexport const x = 1;\n", 'src/ui/demo.tsx');
    expect(uiCssMsgs.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('@layer legacy'))).toBe(
      true,
    );

    const layoutMsgs = await lintSnippet("import './globals.css';\nexport const x = 1;\n", 'src/app/layout.tsx');
    expect(layoutMsgs.filter((m) => m.ruleId === 'no-restricted-imports')).toEqual([]);
  });
});
