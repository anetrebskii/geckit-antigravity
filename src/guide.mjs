// What Antigravity CLI is told about GeckIt: one global rule file of GeckIt's own,
// ~/.gemini/config/rules/geckit.md, which agy loads for every conversation (docs: https://antigravity.google/docs/rules/).
// A file of its own rather than a line in ~/.gemini/GEMINI.md: that file is shared with Gemini CLI,
// and agy's @-imports use a different syntax, so nothing the person wrote is touched.
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const cli = () => join(homedir(), '.geckit', 'bin', 'geckit').replaceAll('\\', '/')

/** Where the rule lives. */
export const guidePath = () => join(homedir(), '.gemini', 'config', 'rules', 'geckit.md')

/** Rule files need frontmatter with a trigger, or agy discards them; always_on puts it in every prompt. */
const FRONT = '---\ntrigger: always_on\ndescription: "How to work inside GeckIt, the desktop app running this conversation."\n---\n\n'

export const guideText = (path = cli()) => `# Working in GeckIt

This conversation is run by GeckIt, a desktop app, rather than by somebody at a terminal. GeckIt writes this file and rewrites it when it starts, so nothing added here is kept; put your own instructions in ~/.gemini/GEMINI.md or a rule file of your own instead.

## What the person sees

Each conversation is a card on a board with the columns To do, In progress and Done. The card shows its title, its project and the first line of the last thing you said. So make the first line of every answer say where the work stands: what is finished, what is left, or what you need from the person. Explain after that line.

## Goals

The person may set a goal with \`/goal <condition>\`. You do not set or clear goals yourself. When the condition holds, say what proves it; when it cannot be met, say what stands in the way.

## Links

Every web address written in the conversation is collected on its card. Write the whole address of anything you produce or change, such as a pull request, an issue or a deployment. A file path is not a link.

## Asking GeckIt about the work

\`${path}\` reads the conversations GeckIt holds. Use it instead of reading other tools' files.

\`\`\`
${path} sessions --today
${path} show <id> --last 10
${path} instructions app
\`\`\`
`

/** Puts GeckIt's rule where Antigravity CLI reads it, or takes it away again. Touches no other file. */
export async function keepAgyGuide(wanted) {
  const path = guidePath()
  if (!wanted) {
    await rm(path, { force: true }).catch(() => undefined)
    return
  }
  await mkdir(join(path, '..'), { recursive: true }).catch(() => undefined)
  await writeFile(path, `${FRONT}${guideText()}`).catch(() => undefined)
}
