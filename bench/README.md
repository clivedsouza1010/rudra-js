# bench

This is a single cold pass of 500 seeded shoppers (ten to a page) in each generation mode, with the
cost of each mode. It's a measurement of the framework, not of a model. Nothing here will make a
billed call.

## The arms

- `b deterministic`: no provider at all. All views will be the deterministic fallback component. If
  a model gets called even once, this arm will fail.
- `c cohort`: a stub provider in `cohort` mode, with a memory cache. Shoppers share a single
  generation if they match on page, segment and whether they have any history. This is why the cache
  hit rate comes from this arm.
- `d per-shopper`: the stub from the cohort arm, but in `per-shopper` mode. With a single generation
  for each shopper, there's almost nothing left to share.

The letters come from a four-arm plan. Arm a, the usual baseline, is a client-rendered page with a
deterministic recommender. It's not run in this bench.

An arm may only be answered by the stub or by nothing at all. If a real provider answers, the run
will refuse to publish that arm.

## Running it

```sh
ANTHROPIC_API_KEY= RUDRA_REPLAY_ONLY=1 npm run bench
```

There's a separate process for each arm. You will see the table printed to the console. Those
numbers also go to `bench/results/<timestamp>.json`, along with the prices charged and all of the
caveats. That directory is gitignored.

## The columns

- **Views**, **Model calls**: the number of shoppers served and how many of them reached the
  provider.
- **LLM/Cache/Fallback**: the source of each view's component.
- **Cache hits**: the share of views served from the cache. Keep in mind this is a single cold pass
  at ten views per page. This number would go up with more views per page and down with more pages.
- **Cost / 1k views (ceiling)**: a cold-call ceiling. When the bench starts, it reads the token
  counts from the dearest committed `recommendations` transcript in `examples/demo/recordings/`. In
  this bench, the cached prefix that the recorded call read back is billed as written. But a real
  run will write this prefix once and read it back for less. This is why the number is close to
  twice a steady-state cost. Read it as a ceiling, _not_ as what a run would cost you.
- **CPU ms**: user plus system time for the arm's process (parse, digest, select, reconcile and
  render). There's no model call in it.

There are no timing columns. The stub answers far below the millisecond that `Date.now()` can see,
so a median would just be a 0 or a 1 written down as a result.
