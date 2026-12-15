import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  MAX_ATTACHMENT_BYTES,
  addBuild,
  addNote,
  addRole,
  benchNotes,
  buildNotes,
  buildTitle,
  childrenOf,
  deleteBuild,
  derivedFrom,
  getBuild,
  normalizeWorkshop,
  reportCount,
  reusedPartCount,
  sourceSentence,
  updateBuild,
  versionChains,
} from '../src/shared/model'
import { generateShortWorkshopPack, generateWorkshopPack, packSizeWords, previewReply, REPLY_END, REPLY_START } from '../src/shared/pack'
import { rebaseChanges } from '../src/shared/merge'
import { renderWorkshopMarkdown } from '../src/shared/markdown'
import type { BuildDraft, SourceDraft, Workshop } from '../src/shared/types'

function seed(): Workshop {
  return normalizeWorkshop(JSON.parse(readFileSync(new URL('../workshop.json', import.meta.url), 'utf8')))
}

const stamp = (n: number) => `2026-12-15T07:00:${String(n).padStart(2, '0')}.000Z`

function draft(over: Partial<BuildDraft> & { roleId: string; title: string }): BuildDraft {
  return {
    description: 'A plain test build.',
    spec: '',
    material: '',
    tools: '',
    code: '',
    codeName: '',
    attachment: null,
    builtOn: null,
    sources: [],
    author: 'Test Maker',
    ...over,
  }
}

function threeChain() {
  let w = seed()
  const two = addBuild(w, draft({ roleId: 'blacksmith', title: '2 lb hammer', spec: '2 lb head, 13 in handle', author: 'AI Two', builtOn: 'bld_plain_1lb_hammer' }), { now: stamp(1), id: 'bld_2lb_hammer' })
  w = two.workshop
  const three = addBuild(w, draft({ roleId: 'blacksmith', title: '3 lb hammer', spec: '3 lb head, 14 in handle', author: 'AI Three', builtOn: two.build.id }), { now: stamp(2), id: 'bld_3lb_hammer' })
  w = three.workshop
  return { w, two: two.build, three: three.build }
}

function hammerChain() {
  const base = threeChain()
  const four = addBuild(base.w, draft({ roleId: 'blacksmith', title: '4 lb hammer', spec: '4 lb head, 15 in handle', author: 'AI Four', builtOn: base.three.id }), { now: stamp(3), id: 'bld_4lb_hammer' })
  return { ...base, w: four.workshop, four: four.build }
}

describe('seed workshop', () => {
  test('starts with the eight benches and one starter build only', () => {
    const w = seed()
    expect(w.schema).toBe(1)
    expect(w.roles.map((r) => r.name)).toEqual([
      'Blacksmith',
      'Cold Expert',
      'Hardware Engineer',
      'Engineer',
      'Carpenter',
      'Plumber',
      'Code Expert',
      'Security',
    ])
    expect(w.builds).toHaveLength(1)
    expect(w.builds[0].title).toBe('Plain 1 lb hammer')
    expect(w.builds[0].roleId).toBe('blacksmith')
    expect(w.builds[0].builtOn).toBeNull()
    expect(w.builds[0].sources).toEqual([])
    // Older builds without a tools field still load, with an empty string.
    expect(w.builds[0].tools).toBe('')
    expect(w.notes).toEqual([])
    expect(w.log.map((entry) => entry.summary)).toEqual([
      'The Workshop opened with 8 benches.',
      'Starter example added Plain 1 lb hammer to Blacksmith.',
    ])
  })
})

describe('hammer chain and simulator', () => {
  test('a 1-2-3-4 lb chain shows newest first with maker, time and log', () => {
    const { w } = hammerChain()
    const chains = versionChains(w.builds.filter((b) => b.roleId === 'blacksmith'))
    expect(chains).toHaveLength(1)
    expect(chains[0].map((b) => b.title)).toEqual(['4 lb hammer', '3 lb hammer', '2 lb hammer', 'Plain 1 lb hammer'])
    expect(chains[0].map((b) => b.author)).toEqual(['AI Four', 'AI Three', 'AI Two', 'Starter example'])
    expect(chains[0][2].builtOn).toBe('bld_plain_1lb_hammer')
    expect(w.log.at(-1)?.summary).toBe('AI Four added 4 lb hammer to Blacksmith, built on 3 lb hammer.')
    expect(w.log.at(-1)?.at).toBe(stamp(3))
  })

  test('the simulator is built on the 4 lb hammer and takes parts from two other benches', () => {
    const { w: chain, four, three } = hammerChain()
    const press = addBuild(chain, draft({ roleId: 'hardware-engineer', title: 'Hardware press', description: 'A frame press.', author: 'AI Hardware' }), { now: stamp(4), id: 'bld_press' })
    const valve = addBuild(press.workshop, draft({ roleId: 'plumber', title: 'Valve', description: 'A spring valve.', author: 'AI Plumber' }), { now: stamp(5), id: 'bld_plumber' })
    const sim = addBuild(
      valve.workshop,
      draft({
        roleId: 'engineer',
        title: 'Hammer-hit simulator',
        description: 'Simulates hammer hits without using real force.',
        spec: 'Desk-sized test rig',
        material: 'Press frame, valve spring, hammer head',
        author: 'AI Code',
        builtOn: four.id,
        sources: [
          { sourceId: press.build.id, relation: 'taken-apart', part: 'frame' },
          { sourceId: valve.build.id, relation: 'moved-bench', part: 'spring' },
        ],
      }),
      { now: stamp(6), id: 'bld_sim' },
    )
    const w = sim.workshop
    const simulator = sim.build

    expect(simulator.builtOn).toBe(four.id)
    expect(buildTitle(w, simulator.builtOn!)).toBe('4 lb hammer')
    expect(simulator.sources).toEqual([
      { sourceId: press.build.id, relation: 'taken-apart', part: 'frame' },
      { sourceId: valve.build.id, relation: 'moved-bench', part: 'spring' },
    ])
    expect(sourceSentence(w, simulator.sources[0])).toBe('Took the frame from Hardware press.')
    expect(sourceSentence(w, simulator.sources[1])).toBe('Moved the spring from Valve on the Plumber bench.')
    expect(childrenOf(w, four.id).map((b) => b.title)).toEqual(['Hammer-hit simulator'])
    expect(derivedFrom(w, press.build.id).map((b) => b.title)).toEqual(['Hammer-hit simulator'])
    expect(derivedFrom(w, valve.build.id).map((b) => b.title)).toEqual(['Hammer-hit simulator'])
    expect(w.log.at(-1)?.summary).toBe('AI Code added Hammer-hit simulator to Engineer, built on 4 lb hammer, with parts from 2 builds.')
    expect(reusedPartCount(w)).toBe(2)

    const markdown = renderWorkshopMarkdown(w)
    const simMd = markdown[`builds/${simulator.id}.md`]
    expect(simMd).toContain('Built on [4 lb hammer](../builds/bld_4lb_hammer.md)')
    expect(simMd).toContain('[Hardware press](../builds/bld_press.md)')
    expect(simMd).toContain('[Valve](../builds/bld_plumber.md)')
    expect(simMd).toContain('Moved the spring from Valve on the Plumber bench.')
    const fourMd = markdown['builds/bld_4lb_hammer.md']
    expect(fourMd).toContain('Built on by [Hammer-hit simulator](../builds/bld_sim.md)')
    const pressMd = markdown['builds/bld_press.md']
    expect(pressMd).toContain('Used in [Hammer-hit simulator](../builds/bld_sim.md)')
    expect(markdown['roles/engineer.md']).toContain('[Hammer-hit simulator](../builds/bld_sim.md)')
    expect(three.id).not.toBe(four.id)
  })

  test('a made-new build can combine several builds, and bad links are rejected', () => {
    const { w } = hammerChain()
    const press = addBuild(w, draft({ roleId: 'hardware-engineer', title: 'Press', author: 'AI Hardware' }), { now: stamp(4) })
    const valve = addBuild(press.workshop, draft({ roleId: 'plumber', title: 'Valve', author: 'AI Plumber' }), { now: stamp(5) })
    const combined = addBuild(
      valve.workshop,
      draft({
        roleId: 'cold-expert',
        title: 'Cold rig',
        author: 'AI Cold',
        sources: [
          { sourceId: press.build.id, relation: 'made-new', part: '' },
          { sourceId: valve.build.id, relation: 'moved-bench', part: 'spring' },
        ],
      }),
      { now: stamp(6) },
    )
    expect(combined.build.sources[0]).toEqual({ sourceId: press.build.id, relation: 'made-new', part: '' })
    expect(sourceSentence(combined.workshop, combined.build.sources[0])).toBe('Made new from Press.')
    // A moved part must come from another bench, not the same bench.
    expect(() =>
      addBuild(w, draft({ roleId: 'blacksmith', title: 'Bad move', author: 'AI One', sources: [{ sourceId: 'bld_plain_1lb_hammer', relation: 'moved-bench', part: 'head' }] })),
    ).toThrow(/different bench/i)
    // Taken-apart needs a part name.
    expect(() =>
      addBuild(w, draft({ roleId: 'blacksmith', title: 'No part', author: 'AI One', sources: [{ sourceId: 'bld_plain_1lb_hammer', relation: 'taken-apart', part: '' }] })),
    ).toThrow(/what part/i)
    // Built on must exist and cannot loop.
    expect(() => addBuild(w, draft({ roleId: 'blacksmith', title: 'Missing parent', author: 'AI One', builtOn: 'bld_nope' }))).toThrow(/not in the workshop/i)
    expect(() => updateBuild(w, 'bld_plain_1lb_hammer', { builtOn: 'bld_2lb_hammer' }, { editor: 'AI One' })).toThrow(/loop/i)
  })
})

describe('bench, fix, delete, notes and files', () => {
  test('add a role with just a name and one line', () => {
    const result = addRole(seed(), { name: 'Welder', line: 'Joins metal parts with heat.', author: 'Mike' }, { now: stamp(10) })
    expect(result.role.id).toBe('welder')
    expect(result.role.name).toBe('Welder')
    expect(result.workshop.roles).toHaveLength(9)
    expect(result.workshop.log.at(-1)?.summary).toBe('Mike added the Welder bench.')
    expect(() => addRole(result.workshop, { name: 'welder', line: 'Again.', author: 'Mike' })).toThrow(/already exists/i)
    const second = addRole(result.workshop, { name: 'Welder!', line: 'Another line.', author: 'Mike' }).role
    expect(second.id).toBe('welder-2')
    expect(() => addRole(seed(), { name: 'Tester', line: '', author: 'Mike' })).toThrow(/short line/i)
  })

  test('fix keeps the original maker and records who fixed it', () => {
    const { w, two } = hammerChain()
    const fixed = updateBuild(
      w,
      two.id,
      { spec: '2 lb head, 14 in handle', description: 'A stronger 2 lb hammer.' },
      { editor: 'Mike' },
      { now: stamp(20) },
    )
    const build = fixed.build
    expect(build.author).toBe('AI Two')
    expect(build.createdAt).toBe(stamp(1))
    expect(build.updatedAt).toBe(stamp(20))
    expect(build.updatedBy).toBe('Mike')
    expect(build.spec).toBe('2 lb head, 14 in handle')
    expect(fixed.workshop.log.at(-1)?.summary).toBe('Mike fixed 2 lb hammer: changed description and size or spec.')
    expect(() => updateBuild(w, two.id, { spec: '2 lb head, 13 in handle' }, { editor: 'Mike' })).toThrow(/Nothing changed/i)
  })

  test('delete clears links and notes, and logs the removal in one line', () => {
    const { w } = hammerChain()
    const press = addBuild(w, draft({ roleId: 'hardware-engineer', title: 'Press', author: 'AI Hardware' }), { now: stamp(4) })
    const withNote = addNote(press.workshop, { buildId: press.build.id, author: 'Mike', body: 'This press is useful.' }, { now: stamp(5) })
    const childBefore = getBuild(withNote.workshop, 'bld_2lb_hammer')!
    const removed = deleteBuild(withNote.workshop, 'bld_plain_1lb_hammer', { actor: 'Mike' }, { now: stamp(6) })
    expect(getBuild(removed.workshop, 'bld_plain_1lb_hammer')).toBeUndefined()
    // 2 lb hammer was built on the 1 lb hammer; its link is cleared, but it is not marked as fixed.
    expect(getBuild(removed.workshop, 'bld_2lb_hammer')?.builtOn).toBeNull()
    expect(getBuild(removed.workshop, 'bld_2lb_hammer')?.updatedBy).toBe(childBefore.updatedBy)
    expect(getBuild(removed.workshop, 'bld_2lb_hammer')?.updatedAt).toBe(childBefore.updatedAt)
    expect(removed.clearedLinks).toBe(1)
    expect(getBuild(removed.workshop, press.build.id)).toBeDefined()
    expect(buildNotes(removed.workshop, press.build.id)).toHaveLength(1)
    expect(removed.workshop.log.at(-1)?.summary).toBe('Mike removed Plain 1 lb hammer from Blacksmith. Cleared 1 link to it.')
    // Deleting the press clears its note and the simulator links if any.
    const pressGone = deleteBuild(removed.workshop, press.build.id, { actor: 'Mike' }, { now: stamp(7) })
    expect(buildNotes(pressGone.workshop, press.build.id)).toHaveLength(0)
    expect(pressGone.clearedLinks).toBe(0)
    expect(pressGone.workshop.notes).toHaveLength(0)
  })

  test('notes attach to a bench or a build and show in the log', () => {
    const withBenchNote = addNote(seed(), { roleId: 'blacksmith', author: 'Mike', body: 'Start with the 1 lb head.' }, { now: stamp(8) })
    expect(benchNotes(withBenchNote.workshop, 'blacksmith')).toHaveLength(1)
    expect(withBenchNote.workshop.log.at(-1)?.summary).toBe('Mike added a note on the Blacksmith bench.')
    const withBuildNote = addNote(withBenchNote.workshop, { buildId: 'bld_plain_1lb_hammer', author: 'Gemini', body: 'Try a 2 lb version.' }, { now: stamp(9) })
    expect(buildNotes(withBuildNote.workshop, 'bld_plain_1lb_hammer')).toHaveLength(1)
    expect(buildNotes(withBuildNote.workshop, 'bld_plain_1lb_hammer')[0].roleId).toBe('blacksmith')
    expect(withBuildNote.workshop.log.at(-1)?.summary).toBe('Gemini added a note on Plain 1 lb hammer.')
    expect(() => addNote(seed(), { roleId: 'blacksmith', author: 'Mike', body: '   ' })).toThrow(/Write a note/i)
  })

  test('tools used are saved, fixed, shown in the build page data, Markdown, and the pack', () => {
    const added = addBuild(
      seed(),
      draft({
        roleId: 'blacksmith',
        title: 'Engraved hammer',
        author: 'Mike',
        tools: 'Gemini image tool for the picture; build code from bld_plain_1lb_hammer',
      }),
      { now: stamp(12), id: 'bld_engraved' },
    )
    expect(added.build.tools).toBe('Gemini image tool for the picture; build code from bld_plain_1lb_hammer')

    const fixed = updateBuild(
      added.workshop,
      added.build.id,
      { tools: 'Gemini image tool for the picture\nBuild code from bld_plain_1lb_hammer' },
      { editor: 'Mike' },
      { now: stamp(13) },
    )
    expect(fixed.build.tools).toBe('Gemini image tool for the picture\nBuild code from bld_plain_1lb_hammer')
    expect(fixed.workshop.log.at(-1)?.summary).toBe('Mike fixed Engraved hammer: changed tools used.')

    // Existing builds without tools still normalize and can be edited.
    const old = JSON.parse(readFileSync(new URL('../workshop.json', import.meta.url), 'utf8'))
    expect('tools' in old.builds[0]).toBe(false)
    const normalized = normalizeWorkshop(old)
    expect(normalized.builds[0].tools).toBe('')
    expect(() => updateBuild(normalized, 'bld_plain_1lb_hammer', { tools: 'Gemini image tool' }, { editor: 'Mike' })).not.toThrow()

    const markdown = renderWorkshopMarkdown(fixed.workshop)
    expect(markdown['builds/bld_engraved.md']).toContain('Tools used: Gemini image tool for the picture / Build code from bld_plain_1lb_hammer')
    expect(markdown['roles/blacksmith.md']).toContain('Tools used: Gemini image tool for the picture / Build code from bld_plain_1lb_hammer')

    const pack = generateWorkshopPack(fixed.workshop, { repoUrl: 'https://github.com/michaellearns30-ship-it/workshop', now: stamp(14) })
    expect(pack).toContain('Write down every tool you used to make this build: its name, who made it, and where it came from. If you used code or a part from another build, name that build and its id. Never hide a tool.')
    expect(pack).toContain('tools used: Gemini image tool for the picture / Build code from bld_plain_1lb_hammer')
    expect(pack).toContain('tools used: not given')
  })

  test('a pasted reply can add and fix tools used', () => {
    const reply = {
      addBuilds: [
        {
          id: 'bld_tool_test',
          roleId: 'blacksmith',
          title: 'Tool test build',
          description: 'A build that lists its tools.',
          tools: 'Gemini image tool for the picture; code from bld_plain_1lb_hammer',
          madeBy: 'Gemini',
        },
      ],
      fixBuilds: [{ id: 'bld_plain_1lb_hammer', tools: 'Hand-drawn sketch; notes from Mike', by: 'Gemini' }],
    }
    const preview = previewReply(seed(), JSON.stringify(reply), { now: stamp(15) })
    expect(preview.report.warnings).toEqual([])
    expect(getBuild(preview.next, 'bld_tool_test')!.tools).toBe('Gemini image tool for the picture; code from bld_plain_1lb_hammer')
    expect(getBuild(preview.next, 'bld_plain_1lb_hammer')!.tools).toBe('Hand-drawn sketch; notes from Mike')
  })

  test('a small file can be attached and an oversized file is rejected', () => {
    const file = { name: 'notes.txt', type: 'text/plain', size: 5, dataBase64: 'aGVsbG8=' }
    const added = addBuild(seed(), draft({ roleId: 'blacksmith', title: 'File hammer', author: 'Mike', attachment: file }))
    expect(added.build.attachment).toEqual(file)
    expect(() =>
      addBuild(seed(), draft({ roleId: 'blacksmith', title: 'Big file', author: 'Mike', attachment: { ...file, size: MAX_ATTACHMENT_BYTES + 1 } })),
    ).toThrow(/too big/i)
  })
})

describe('workshop pack and paste reply', () => {
  test('the pack has the whole workshop as text, the rules, and a reply form', () => {
    const { w } = hammerChain()
    const pack = generateWorkshopPack(w, { repoUrl: 'https://github.com/michaellearns30-ship-it/workshop', liveUrl: 'https://michaellearns30-ship-it.github.io/workshop/', now: stamp(30) })
    expect(pack).toContain('THE WORKSHOP — WORKSHOP PACK')
    expect(pack).toContain('HOW TO REPLY')
    expect(pack).toContain('=== AT A GLANCE ===')
    expect(pack).toContain('[bld_plain_1lb_hammer] Plain 1 lb hammer')
    expect(pack).toContain('[bld_4lb_hammer] 4 lb hammer')
    expect(pack).toContain(REPLY_START)
    expect(pack.endsWith(REPLY_END)).toBe(true)
    expect(pack).toContain('"addBuilds": []')
    expect(pack).toContain('taken-apart')
    expect(pack).toContain('"schema": 1')
    // The embedded full data is the whole workshop and parses back to the same builds.
    const start = pack.indexOf('=== FULL WORKSHOP DATA (workshop.json) ===')
    const end = pack.indexOf('=== END FULL WORKSHOP DATA ===')
    const data = JSON.parse(pack.slice(start + '=== FULL WORKSHOP DATA (workshop.json) ==='.length, end).trim())
    expect(data.builds).toHaveLength(w.builds.length)
  })

  test('the short pack keeps rules, benches and short build entries, with no full data or log', () => {
    const { w } = hammerChain()
    const fixed = updateBuild(
      w,
      'bld_2lb_hammer',
      {
        tools: 'Gemini image tool for the picture\nBuild code from bld_plain_1lb_hammer',
        codeName: 'hammer.js',
        code: 'const a = 1\n'.repeat(200),
        description: 'A short description of the two pound hammer.',
      },
      { editor: 'Mike' },
      { now: stamp(9) },
    ).workshop
    const opts = { repoUrl: 'https://github.com/michaellearns30-ship-it/workshop', liveUrl: 'https://michaellearns30-ship-it.github.io/workshop/', now: stamp(31) }
    const short = generateShortWorkshopPack(fixed, opts)
    const full = generateWorkshopPack(fixed, opts)
    expect(short).toContain('THE WORKSHOP — SHORT PACK')
    expect(short).toContain('Write down every tool you used to make this build: its name, who made it, and where it came from. If you used code or a part from another build, name that build and its id. Never hide a tool.')
    expect(short).toContain('HOW TO REPLY')
    expect(short).toContain('[blacksmith] Blacksmith:')
    expect(short).toContain('[bld_2lb_hammer] 2 lb hammer')
    expect(short).toContain('bench: blacksmith (Blacksmith) | madeBy: AI Two')
    expect(short).toContain('builtOn: [bld_plain_1lb_hammer] Plain 1 lb hammer')
    expect(short).toContain('tools: Gemini image tool for the picture / Build code from bld_plain_1lb_hammer')
    expect(short).toContain('codeName: hammer.js')
    expect(short).toContain('description: A short description of the two pound hammer.')
    expect(short).toContain('code cut for length, full code on the live page')
    expect(short).toContain(REPLY_START)
    expect(short.endsWith(REPLY_END)).toBe(true)
    expect(short).not.toContain('=== FULL WORKSHOP DATA')
    expect(short).not.toContain('ACTIVITY LOG')
    // Short code stays whole.
    const small = addBuild(seed(), draft({ roleId: 'code-expert', title: 'Small script', author: 'AI Code', code: 'print(1)', codeName: 'small.py' }), { now: stamp(10), id: 'bld_small' }).workshop
    const shortSmall = generateShortWorkshopPack(small, opts)
    expect(shortSmall).toContain('  code:\nprint(1)\n  end code')
    expect(shortSmall).not.toContain('code cut for length')
    expect(short.length).toBeLessThan(full.length)
  })

  test('pack sizes use plain words', () => {
    expect(packSizeWords(320)).toBe('320 characters')
    expect(packSizeWords(1)).toBe('1 character')
    expect(packSizeWords(6040)).toBe('about 6,000 characters')
    expect(packSizeWords(16348)).toBe('about 16,300 characters')
  })

  test('a reply merges new benches, builds, fixes and notes with automatic links and log lines', () => {
    const { w } = threeChain()
    const reply = {
      addRoles: [{ name: 'Welder', line: 'Joins metal parts with heat.', by: 'Gemini' }],
      addBuilds: [
        {
          id: 'bld_4lb_hammer',
          roleId: 'blacksmith',
          title: '4 lb hammer',
          description: 'A heavy 4 lb hammer for big hits.',
          spec: '4 lb head, 16 in handle',
          material: 'Steel head, hickory handle',
          madeBy: 'Gemini',
          builtOn: 'bld_3lb_hammer',
          sources: [],
        },
        {
          id: 'bld_sim',
          roleId: 'engineer',
          title: 'Hammer-hit simulator',
          description: 'Simulates hammer hits without using real force.',
          spec: 'Desk-sized test rig',
          madeBy: 'Gemini',
          builtOn: 'bld_4lb_hammer',
          sources: [
            { sourceId: 'bld_press', relation: 'taken-apart', part: 'frame' },
            { sourceId: 'bld_plumber', relation: 'moved-bench', part: 'spring' },
          ],
        },
        { id: 'bld_press', roleId: 'hardware-engineer', title: 'Press', description: 'A frame press.', madeBy: 'Gemini' },
        { id: 'bld_plumber', roleId: 'plumber', title: 'Valve', description: 'A spring valve.', madeBy: 'Gemini' },
        { id: 'bld_welder', bench: 'Welder', title: 'Welded joint', description: 'A test joint.', madeBy: 'Gemini' },
      ],
      fixBuilds: [{ id: 'bld_plain_1lb_hammer', spec: '1 lb head, 12 in handle', material: 'Steel head, ash handle', by: 'Gemini' }],
      addNotes: [{ buildId: 'bld_sim', text: 'Try measuring the spring force next.', by: 'Gemini' }],
    }
    const replyText = `Here is my reply.\n${REPLY_START}\n${JSON.stringify(reply, null, 2)}\n${REPLY_END}\nThanks.`
    const preview = previewReply(w, replyText, { now: stamp(40) })
    expect(preview.report.warnings).toEqual([])
    expect(preview.report.rolesAdded).toEqual(['Welder'])
    expect(preview.report.buildsAdded).toEqual(['4 lb hammer', 'Press', 'Valve', 'Welded joint', 'Hammer-hit simulator'])
    expect(preview.report.buildsFixed).toEqual(['Plain 1 lb hammer'])
    expect(preview.report.notesAdded).toHaveLength(1)
    // The original workshop was not changed by preview.
    expect(w.builds).toHaveLength(3)
    expect(w.roles).toHaveLength(8)

    const next = preview.next
    expect(next.roles).toHaveLength(9)
    expect(next.builds).toHaveLength(8)
    const sim = getBuild(next, 'bld_sim')!
    expect(sim.builtOn).toBe('bld_4lb_hammer')
    expect(sim.sources.map((s) => s.sourceId)).toEqual(['bld_press', 'bld_plumber'])
    expect(sim.author).toBe('Gemini')
    expect(getBuild(next, 'bld_plain_1lb_hammer')!.material).toBe('Steel head, ash handle')
    expect(getBuild(next, 'bld_plain_1lb_hammer')!.updatedBy).toBe('Gemini')
    expect(next.notes[0].buildId).toBe('bld_sim')
    expect(next.log.some((entry) => entry.summary === 'Gemini added Hammer-hit simulator to Engineer, built on 4 lb hammer, with parts from 2 builds.')).toBe(true)
    expect(next.log.some((entry) => entry.summary === 'Gemini fixed Plain 1 lb hammer: changed material.')).toBe(true)
    expect(next.log.some((entry) => entry.summary === 'Gemini added a note on Hammer-hit simulator.')).toBe(true)
    expect(next.log.some((entry) => entry.summary === 'Gemini added Welded joint to Welder.')).toBe(true)
  })

  test('pasting the same reply twice does not duplicate builds or notes', () => {
    const reply = {
      addBuilds: [{ id: 'bld_once', roleId: 'blacksmith', title: 'Only once', description: 'A build.', madeBy: 'Gemini' }],
      addNotes: [{ bench: 'blacksmith', text: 'One note.', by: 'Gemini' }],
    }
    const first = previewReply(seed(), JSON.stringify({ addBuilds: reply.addBuilds, addNotes: reply.addNotes }), { now: stamp(41) })
    expect(first.report.buildsAdded).toHaveLength(1)
    expect(first.report.notesAdded).toHaveLength(1)
    const second = previewReply(first.next, JSON.stringify({ addBuilds: reply.addBuilds, addNotes: reply.addNotes }), { now: stamp(42) })
    expect(second.report.buildsAdded).toHaveLength(0)
    expect(second.report.notesAdded).toHaveLength(0)
    expect(second.report.warnings.some((warning) => /already exists/i.test(warning))).toBe(true)
    expect(second.next.builds.filter((b) => b.id === 'bld_once')).toHaveLength(1)
    expect(second.next.notes).toHaveLength(1)
  })

  test('bad replies are explained and nothing is applied', () => {
    expect(() => previewReply(seed(), 'not json at all')).toThrow(/could not find valid JSON/i)
    expect(() => previewReply(seed(), '{"hello":"world"}')).toThrow(/needs addRoles/i)
    const bad = previewReply(
      seed(),
      JSON.stringify({
        addBuilds: [
          { roleId: 'blacksmith', title: 'Bad parent', description: 'x', madeBy: 'Gemini', builtOn: 'missing' },
          { roleId: 'nope', title: 'Bad bench', description: 'x', madeBy: 'Gemini' },
          { roleId: 'blacksmith', title: 'Same bench move', description: 'x', madeBy: 'Gemini', sources: [{ sourceId: 'bld_plain_1lb_hammer', relation: 'moved-bench', part: 'head' }] },
        ],
      }),
      { now: stamp(43) },
    )
    expect(reportCount(bad.report)).toBe(0)
    expect(bad.report.warnings).toHaveLength(3)
    expect(bad.report.warnings.join(' ')).toMatch(/not found/i)
    expect(bad.report.warnings.join(' ')).toMatch(/different bench/i)
  })

  test('a pasted full workshop JSON adds new items but ignores fake log lines and stale edits', () => {
    const incoming = addBuild(seed(), draft({ roleId: 'blacksmith', title: '2 lb hammer', author: 'Gemini', builtOn: 'bld_plain_1lb_hammer' }), { now: stamp(50) }).workshop
    // A fake log line added by an AI must not be imported.
    incoming.log.push({ id: 'log_fake', at: stamp(51), actor: 'Fake', action: 'build', summary: 'Fake added something.' })
    const preview = previewReply(seed(), '````json\n' + JSON.stringify(incoming) + '\n````', { now: stamp(52) })
    expect(preview.report.buildsAdded).toEqual(['2 lb hammer'])
    expect(preview.next.log.some((entry) => entry.id === 'log_fake')).toBe(false)
    expect(preview.next.log.some((entry) => entry.summary.includes('Fake added'))).toBe(false)
    expect(preview.next.builds).toHaveLength(2)
    expect(preview.next.builds[1].builtOn).toBe('bld_plain_1lb_hammer')

    // A full-data edit without a newer updatedAt is not applied.
    const stale = structuredClone(preview.next)
    stale.builds[0].spec = 'Changed without a stamp'
    const stalePreview = previewReply(preview.next, JSON.stringify(stale), { now: stamp(53) })
    expect(getBuild(stalePreview.next, 'bld_plain_1lb_hammer')!.spec).toBe('1 lb head, 12 in handle')
    expect(stalePreview.report.warnings.join(' ')).toMatch(/fixBuilds/i)

    // With a newer updatedAt, the full-data edit is applied.
    const newer = structuredClone(preview.next)
    newer.builds[0].spec = '1 lb head, 11 in handle'
    newer.builds[0].updatedAt = stamp(54)
    newer.builds[0].updatedBy = 'Gemini'
    const newerPreview = previewReply(preview.next, JSON.stringify(newer), { now: stamp(55) })
    expect(getBuild(newerPreview.next, 'bld_plain_1lb_hammer')!.spec).toBe('1 lb head, 11 in handle')
    expect(newerPreview.report.buildsFixed).toEqual(['Plain 1 lb hammer'])
  })
})

describe('concurrent saves', () => {
  test('a local change is replayed on top of a new remote build without losing either', () => {
    const base = seed()
    // This browser adds a 2 lb hammer and fixes the starter material.
    const localAdd = addBuild(base, draft({ roleId: 'blacksmith', title: '2 lb hammer', author: 'Local AI', builtOn: 'bld_plain_1lb_hammer' }), { now: stamp(60) })
    const local = updateBuild(localAdd.workshop, 'bld_plain_1lb_hammer', { material: 'Steel head, ash handle' }, { editor: 'Local AI' }, { now: stamp(61) }).workshop
    // Before it saves, another AI adds a plumber's valve to GitHub.
    const remote = addBuild(base, draft({ roleId: 'plumber', title: 'Valve', author: 'Remote AI' }), { now: stamp(62) }).workshop
    const merged = rebaseChanges(base, local, remote, stamp(63))
    expect(merged.builds.map((b) => b.title)).toContain('2 lb hammer')
    expect(merged.builds.map((b) => b.title)).toContain('Valve')
    expect(getBuild(merged, 'bld_plain_1lb_hammer')!.material).toBe('Steel head, ash handle')
    expect(merged.log.some((entry) => entry.summary === 'Local AI added 2 lb hammer to Blacksmith, built on Plain 1 lb hammer.')).toBe(true)
    expect(merged.log.some((entry) => entry.summary === 'Remote AI added Valve to Plumber.')).toBe(true)
    expect(merged.log.some((entry) => entry.summary === 'Local AI fixed Plain 1 lb hammer: changed material.')).toBe(true)
    expect(merged.log.map((entry) => entry.at)).toEqual([...merged.log.map((entry) => entry.at)].sort())
    expect(merged.updatedAt).toBe(stamp(63))
  })

  test('a local delete also clears links on builds added remotely at the same time', () => {
    const base = hammerChain().w
    const local = deleteBuild(base, 'bld_plain_1lb_hammer', { actor: 'Mike' }, { now: stamp(70) }).workshop
    const remote = addBuild(base, draft({ roleId: 'blacksmith', title: '5 lb hammer', author: 'Remote AI', builtOn: 'bld_plain_1lb_hammer' }), { now: stamp(71) }).workshop
    const merged = rebaseChanges(base, local, remote, stamp(72))
    expect(getBuild(merged, 'bld_plain_1lb_hammer')).toBeUndefined()
    expect(getBuild(merged, 'bld_2lb_hammer')!.builtOn).toBeNull()
    const remoteId = remote.builds.find((b) => b.title === '5 lb hammer')!.id
    expect(getBuild(merged, remoteId)!.builtOn).toBeNull()
  })
})
