// core/self-test.mjs
// Prova que o verificador pega o que promete: planta erros conhecidos (em memória) e confere se são acusados.

const countOf = (violations, rule) => violations.filter((v) => v.rule === rule).length;

/**
 * O adapter oferece `plant({ rootDir, config })`, que devolve `{ plants: [{ rule, label, overlay }], skipped: [string] }`,
 * e `analyze` aceita `overlay` (`{ "caminho/relativo": "conteúdo" }`) no lugar dos arquivos do disco.
 */
export async function runSelfTest({ adapter, rootDir, config }) {
  if (!adapter.plant) {
    console.error(`✗ A stack "${config.stack}" ainda não tem autoteste.`);
    return { ok: false, exitCode: 2 };
  }
  const { plants, skipped } = await adapter.plant({ rootDir, config });
  if (plants.length === 0) {
    console.error("✗ Nenhuma regra pôde ser testada: a configuração não protege nenhum arquivo deste projeto.");
    return { ok: false, exitCode: 1 };
  }

  const clean = await adapter.analyze({ rootDir, config });
  let missed = 0;
  for (const { rule, label, overlay } of plants) {
    const planted = await adapter.analyze({ rootDir, config, overlay });
    const caught = countOf(planted.violations, rule) > countOf(clean.violations, rule);
    if (!caught) missed += 1;
    console.log(`${caught ? "✓" : "✗"} [${rule}] ${label}`);
  }
  for (const reason of skipped) console.log(`– não testado: ${reason}`);

  if (missed > 0) {
    console.error(`\n✗ ${missed} de ${plants.length} erros plantados passaram sem ser acusados.`);
    return { ok: false, exitCode: 1 };
  }
  console.log(`\n✓ Os ${plants.length} erros plantados foram acusados.`);
  return { ok: true, exitCode: 0 };
}
