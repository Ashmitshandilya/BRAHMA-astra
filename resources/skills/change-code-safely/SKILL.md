---
name: change-code-safely
description: Makes a change in an existing code project without breaking it. Use for bug fixes, new features, refactoring and dependency updates.
---

# Change code safely

## Steps

1. Look before changing. Read the project's own instructions, find how it is run and tested, and run the tests once so you know what already fails.
2. Reproduce the problem, or write down how you will see that the new thing works.
3. Find the cause, not only the place where it shows. Look for other callers of what you are about to change.
4. Make the smallest change that fully solves it, in the style of the code around it. Leave unrelated code alone.
5. Add or adjust a test that fails without the change.
6. Run the tests, the type check and the linter if there are any. Try the real thing when it can be run.
7. Look through your own changes once more. Remove leftovers, debug output and dead code.

## Report

What was wrong or missing, what you changed and in which files, how you checked it with the actual results, and anything you noticed but left alone.

## Avoid

- Skipping or deleting a test to make the run pass.
- Committing, pushing or publishing unless the brief says so.
- Saying something works when it was not run.
