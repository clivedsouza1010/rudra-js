# The demo

This is a small Next.js site to try out rudra-js on a realistic product page. Larchmere Outfitters is a made-up outdoor store. Its product page has a gallery, a buy box, details, specs and reviews. There are also four recommendation sections, which will be filled by rudra-js on the server as part of the same HTML response. Nothing more is fetched after the page loads.

In each section the model chooses the layout, the order of the blocks, the emphasis and the wording. It's core that picks the products to go in a grid or carousel, their order and the line under each.
All of the product facts (title, price, image) come from the demo's catalog. The brand, specs, colors and reviews on the page have been made up per product in `src/fixtures/product-details.ts`. None of that ever reaches the model.

We use fixed seeds for the catalog, the bundles and the shoppers to make sure all clones will see the same demo. We also save the model's answers as transcripts under `recordings/` and commit those to the repo. This means that a clone with no API key will still exercise generation. It will be deterministic and free. If there is no transcript for a prompt, the section will degrade the way it would on any model failure and fall back to core's own picks. You will still get a page.

## The four sections

Each of the sections is a separate slot with candidates of its own. So each will have its own prompt and transcript.

| Section               | Slot                    | Candidates                                                        | Items |
| --------------------- | ----------------------- | ----------------------------------------------------------------- | ----- |
| Discover more options | `recommendations`       | In stock, in the same category                                    | 4     |
| Compare similar items | `compare-similar-items` | The same category, nearest in price                               | 4     |
| More to consider      | `more-to-consider`      | Related categories, such as tents and headlamps next to backpacks | 8     |
| Customers also viewed | `customers-also-viewed` | What other shoppers who browsed this category viewed              | 8     |

"Compare similar items" uses `extendRegistry` to swap the grid and carousel renderers for a
comparison table (see `src/components/compare-table.tsx`). The other three use the renderers from the package, styled by `public/demo-styles.css`. Under each heading there's a note to say whether the model laid that section out and wrote its copy. Either way, core picks the products and the line under each.

You can switch shoppers from the demo bar at the top to see the sections change. Its link turns off `public/demo-styles.css`, a stylesheet written against the class table in the `@rudra-js/react` README. The package itself doesn't have any CSS. With the stylesheet off you'll see the
markup the package emits inside an otherwise styled page. You can also add `?styles=off` to any product URL to do the same.

## What's recorded

There are transcripts for all four sections on two pages, both for shopper S-0001: RJ-00001 (a
backpack) and RJ-00107 (a headlamp). Another shopper will replay them too if their prompt comes out
the same. Any other page or shopper will get core's own picks in any section that has no transcript.
`replay-miss.test.ts` checks all four sections of both pages.

## Running it

```sh
npm run dev --workspace @rudra-js/example-demo
# then visit http://localhost:3000/product/RJ-00001?shopper=S-0001
```

That's replay mode, the default. It bills nothing, whatever keys you have in your environment.

To call the model:

```sh
RUDRA_DEMO_MODE=record npm run dev --workspace @rudra-js/example-demo
```

Record mode will bill one call for each prompt that has no transcript, then write the transcript. If a prompt already has one, it will be replayed for free, even on another page. But a page might need more calls for different shoppers, because a transcript has to match the model id and the prompt. To replace a transcript, you have to delete its file first (the runbook below walks you through this).

Expect the first render of a new prompt in record mode to be slow. We give the model 60 seconds instead of core's 1.5-second default, because it reasons first and then answers. Its specs don't come back inside a second and a half. With that default you couldn't make any recording at all, because a
transcript is only written once the call returns. After a prompt has a transcript there's no more
waiting.

Next will load `examples/demo/.env.local` by itself. That way any key in that file will be picked up without having to be exported. To create the file, just copy `.env.example` to `.env.local`.
`.env.local` is gitignored; `.env.example` isn't.

## Environment

| Variable                 | What it does                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`      | The key record mode calls the model with. Record mode won't start without one; replay mode ignores it.                           |
| `ANTHROPIC_WORKSPACE_ID` | Sent as the workspace header. An identity-linked key belongs to a person across several workspaces, and is rejected without it.  |
| `RUDRA_DEMO_MODE`        | `replay` (the default when unset) or `record`. Any other value and the demo won't start.                                         |
| `RUDRA_REPLAY_ONLY`      | A hard stop on spending: the demo won't start if a key is set or the mode is `record`. The test run and the crawler both set it. |
| `RUDRA_DEMO_RECORDINGS`  | Where transcripts live. Defaults to `recordings/` under the working directory; the test run points it at this folder.            |

## Re-recording a transcript

A transcript's filename is a hash of the model id and both halves of the prompt. Editing `SYSTEM_PROMPT` in `packages/core/src/model-prompt.ts` will orphan all the transcripts at once. So will editing anything the sections all share (the catalog, the shoppers, `buildSlotInput`). A change to just one section's builder, such as its candidates, will only orphan that section's transcripts.
`replay-miss.test.ts` will fail if a section it checks has no transcript. It names the path for each section that missed. Sections that still replay print nothing.

1. To find the hashes, run `npx vitest run 'examples/demo/src/app/product/[sku]/replay-miss.test.ts'`.
   This will fail with a `no recording for this request at <path>` line for each section that doesn't have a transcript. Those file names will be your new hashes. If all of the sections printed a path, all the other files in `recordings/` are orphans. If only some did, the rest will still replay. Because of that, delete only the old file of each section that printed one. You can find a section's files with `grep -lF 'slot \"more-to-consider\"' examples/demo/recordings/*.json`. There will be one per recorded page. You can tell which page each is for from its `Category being browsed` line: `"Backpacks"` is RJ-00001 and `"Headlamps"` is RJ-00107. Only delete the
   headlamp one if your change touched headlamp pages too. To delete a file, use `rm examples/demo/recordings/<old hash>.json`.
2. Start the demo in record mode with `RUDRA_DEMO_MODE=record npm run dev --workspace @rudra-js/example-demo` and visit just that page.
3. Check that `git status --short examples/demo/recordings/` shows each orphan from step 1 as deleted. It should also show a new file for each `no recording` path step 1 printed, with the same names.
4. Run `npm test`. `replay-miss.test.ts` will check all four sections of both pages, for S-0001.
5. Commit the new files along with the deletions.

You will find the whole prompt in a transcript: the system half, the user half and the model's answer. It's plain JSON that will be committed to the repository. This is why you need to record against demo shoppers and demo catalogs only. Don't record real traffic. Don't record in `per-shopper` mode either, since in that mode a real person's likes, basket, views and searches will be put into the prompt. All of it will end up in a file you then commit.
