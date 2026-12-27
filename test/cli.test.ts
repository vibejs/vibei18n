import { it, expect } from "vitest";
import { mkdtemp, writeFile, readFile, readdir, rm, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../tooling/cli.ts";
it("CLI commands create validated types, compiled and pseudo catalogs, extraction and failing CI codes", async () => {
  const root = await mkdtemp(join(tmpdir(), "vibei18n-cli-"));
  try {
    const en = join(root, "en.json"),
      tr = join(root, "tr.json"),
      config = join(root, "config.json"),
      output = join(root, "out");
    await writeFile(en, '{"hello":"Hello {name}","cart":"{n, plural, one {#} other {#}}"}');
    await writeFile(tr, '{"hello":"Merhaba {name}","cart":"{n, plural, other {#}}"}');
    const setup = async (out: string) =>
      writeFile(
        config,
        JSON.stringify({
          sourceLocale: "en",
          resources: [
            { locale: "en", file: en },
            { locale: "tr", file: tr },
          ],
          output: out,
          sources: [join(root, "app.ts")],
        }),
      );
    const messages: string[] = [];
    const log = (text: string) => messages.push(text);
    await setup(join(root, "types.d.ts"));
    expect(await run(["check", "--config", config, "--json"], log)).toBe(0);
    expect(JSON.parse(messages.at(-1)!).ok).toBe(true);
    expect(await run(["generate", "--config", config], log)).toBe(0);
    expect(await readFile(join(root, "types.d.ts"), "utf8")).toContain('"n": number');
    await setup(output);
    expect(await run(["compile", "--config", config], log)).toBe(0);
    expect(
      Array.isArray(JSON.parse(await readFile(join(output, "en.default.json"), "utf8")).hello),
    ).toBe(true);
    expect(await run(["pseudo", "--config", config, "--rtl"], log)).toBe(0);
    expect(await readFile(join(output, "en-XB.default.json"), "utf8")).toContain("name");
    await writeFile(join(root, "app.ts"), "t('hello');t(key);");
    await setup(join(root, "references.json"));
    expect(await run(["extract", "--config", config], log)).toBe(0);
    expect(JSON.parse(await readFile(join(root, "references.json"), "utf8"))).toHaveLength(2);
    await writeFile(tr, '{"hello":"Missing {wrong}"}');
    expect(await run(["check", "--config", config], log)).toBe(1);
    expect(messages.at(-1)).toContain("tr.json");
    expect(await run(["unknown"], log)).toBe(2);
    expect(await run(["check", "--wat"], log)).toBe(2);
    expect(await run(["--help"], log)).toBe(0);
    await mkdir(join(root, "unused"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
it("rejects missing namespaces by default and supports explicit namespace fallback", async () => {
  const root = await mkdtemp(join(tmpdir(), "vibei18n-namespaces-"));
  try {
    await writeFile(join(root, "en.json"), '{"x":"X"}');
    const config = join(root, "config.json");
    const data = {
      sourceLocale: "en",
      resources: [
        { locale: "en", file: "en.json" },
        { locale: "tr", file: "en.json" },
        { locale: "en", namespace: "billing", file: "en.json" },
      ],
      allowMissingNamespaces: false,
    };
    await writeFile(config, JSON.stringify(data));
    const messages: string[] = [];
    expect(await run(["check", "--config", config], (text) => messages.push(text))).toBe(1);
    expect(messages.at(-1)).toContain("tr:billing");
    data.allowMissingNamespaces = true;
    await writeFile(config, JSON.stringify(data));
    expect(await run(["check", "--config", config], () => {})).toBe(0);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
/** A project with messages named like the files that compile writes. */
async function project(output: unknown) {
  const root = await mkdtemp(join(tmpdir(), "vibei18n-output-"));
  const en = '{ "hello": "Hello {name}" }\n';
  const tr = '{ "hello": "Merhaba {name}" }\n';
  await mkdir(join(root, "locales"));
  await symlink(join(root, "locales"), join(root, "linked"));
  await writeFile(join(root, "locales/en.default.json"), en);
  await writeFile(join(root, "locales/tr.default.json"), tr);
  await writeFile(join(root, "app.ts"), "t('hello')");
  await writeFile(
    join(root, "config.json"),
    JSON.stringify({
      sourceLocale: "tr",
      resources: [
        { locale: "tr", file: "locales/tr.default.json" },
        { locale: "en", file: "locales/en.default.json" },
      ],
      output,
      sources: ["app.ts"],
    }),
  );
  const messages: string[] = [];
  return {
    messages,
    cli: (command: string) =>
      run([command, "--config", join(root, "config.json")], (text) => messages.push(text)),
    read: (file: string) => readFile(join(root, file), "utf8"),
    async unchanged() {
      expect((await readdir(join(root, "locales"))).sort()).toEqual([
        "en.default.json",
        "tr.default.json",
      ]);
      expect(await readFile(join(root, "locales/en.default.json"), "utf8")).toBe(en);
      expect(await readFile(join(root, "locales/tr.default.json"), "utf8")).toBe(tr);
      expect(await readFile(join(root, "app.ts"), "utf8")).toBe("t('hello')");
    },
    [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }),
  };
}
it.each([
  ["compile", "locales", "tr.default.json"],
  ["compile", "linked", "tr.default.json"],
  ["extract", "locales/en.default.json", "en.default.json"],
  ["generate", "app.ts", "app.ts"],
])("%s into %s does not overwrite the files that it reads", async (command, output, file) => {
  await using app = await project(output);
  expect(await app.cli(command)).toBe(2);
  expect(app.messages.at(-1)).toContain(file);
  expect(app.messages.at(-1)).toContain("would overwrite");
  await app.unchanged();
});
it("extract does not overwrite the types of generate", async () => {
  await using app = await project("messages.gen.d.ts");
  expect(await app.cli("generate")).toBe(0);
  const types = await app.read("messages.gen.d.ts");
  for (const command of ["extract", "compile", "pseudo"]) {
    expect(await app.cli(command)).toBe(2);
    expect(app.messages.at(-1)).toContain("messages.gen.d.ts");
  }
  expect(await app.read("messages.gen.d.ts")).toBe(types);
});
it("gives each command its own output", async () => {
  await using app = await project({
    generate: "messages.gen.d.ts",
    compile: "compiled",
    extract: "references.json",
  });
  for (const command of ["generate", "compile", "extract"]) expect(await app.cli(command)).toBe(0);
  expect(await app.read("messages.gen.d.ts")).toContain('"hello"');
  expect(JSON.parse(await app.read("compiled/en.default.json")).hello).toHaveLength(2);
  expect(JSON.parse(await app.read("references.json"))).toHaveLength(1);
  expect(await app.cli("pseudo")).toBe(2);
  expect(app.messages.at(-1)).toContain("output.pseudo");
  await app.unchanged();
});
