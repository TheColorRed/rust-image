# Code cleanup

This document is for cleaning up code that has already been written, and may already be committed. Each item describes what to look for in the code as it stands today, not how to write new code.

## Data/Code Flow

1. Find all code that creates an implicit state machine. Make them explicit state machines by defining the states and transitions clearly.
2. Find values passed down through several layers that do not use them, only so a function deep below can receive them. Restructure so the layers in between no longer carry it, for example by grouping related values into one object or by moving the code that needs the value closer to where the value is created. Do not replace the passing with a global or other hidden state.
3. Find data converted back and forth between shapes or formats (for example object to string to object). Keep one form and convert only at the boundary where a different form is required.
4. Find the same fact stored in two places, or a value derived from another and stored separately, where code has to keep them in sync by hand. Keep one source of truth and compute the rest from it.
5. Find input from outside the codebase (users, other programs, databases, services) that is validated, cleaned up, or converted from an old or varying format at several points. Do it once where the input enters the system, so the rest of the code only sees the current shape and can trust it.
6. Find one piece of data called by a different name in each layer. Use one name for it everywhere so it can be traced.

## Over-Engineering

1. Find classes, wrapper functions, or service layers that do nothing except forward calls to another module without adding logic or transformation. Inline them and remove the extra layer.
2. Locate shared helpers or base components bloated with conditional flags and edge-case overrides to serve slightly different callers. Split them back into separate, straightforward functions, keeping any logic the callers truly share in one place.
3. Find functions accepting too many optional arguments, config objects, or boolean modes to alter their behavior. Break them into distinct, single-purpose functions, or an "object of options" pattern that clearly documents each behavior.
4. Find interfaces with a single implementation, factories that always return the same thing, and other abstractions built for variation that never arrived. Replace them with the concrete code they stand in for.

## Code Redundancy

1. Find code blocks across different files that perform the exact same business logic using different variable names or structures. Consolidate them into one clear source of truth.
2. Find null checks, type guards, and fallback branches testing for conditions already guaranteed by the type system or caller. Strip out the unreachable defensive code.
3. Identify unused exports, commented-out blocks, unreachable branches and feature flags that are always on or always off. Delete them completely.
4. Find custom utility functions that simply re-implement or thinly wrap built-in language features, standard library methods, or helpers that already exist elsewhere in the codebase. Replace them with the existing version.

## Hard To Read

1. Find deeply nested conditionals and loops. Flatten them with early returns and guard clauses, or move the inner block into a named function.
2. Find functions or files whose size does not match one idea: long ones that mix several ideas, and many tiny ones that are only ever used together, where following one action means jumping between many places. Split what mixes ideas and merge what is never used apart, so each unit holds exactly one idea.
3. Find the same idea done in different ways in different places (naming, error handling, structure). Pick the style the codebase mostly uses and make the rest match.

## Hard To Debug

1. Find state that is shared or changed from many places (globals, singletons, shared mutable data). Limit changes to one place, or pass the state in explicitly.
2. Find code that only works if things happen in an unwritten order. Make the order explicit, or remove the dependency on it.

## Common AI Habits

1. Find special-case branches that handle one specific input or situation instead of the general rule, such as an `if` for a single value. Work out why the general case fails and fix it there.
2. Find tests that are skipped or disabled, and tests whose expected values were copied from the code's output instead of the requirement. Re-enable the check and fix the code.
3. Find tests that repeat the implementation line by line, mock everything, or assert almost nothing. Rewrite them to check real behavior, so they fail when the code is wrong.

## Type Laxity

1. Find places that bypass the type system, such as catch-all types, forced casts, non-null assertions, and lint or type-check suppression comments. Give each value its real type, or validate it where it enters the system, and remove and fix the bypass.

## Fallbacks And Legacy Support

Fallbacks and old-version support belong only at the edges of the system: incoming calls from other programs, and outgoing calls to databases or services. Inside the codebase there should be one current way to do each thing.

1. Find fallback paths and compatibility code between the codebase's own modules, such as trying the new way and then the old way, or old functions, names, and formats kept "for compatibility" with code that only the codebase itself produces. Pick the current approach, move every remaining caller to it, and delete the rest. When something fails, report the failure instead of quietly falling back.
2. Find support for old incoming calls (old API versions, parameters, or formats) that is not marked as deprecated or has no planned removal. Mark it deprecated, say when it will be removed, and remove it once nothing calls it.
