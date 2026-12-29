# Review verdicts

Both sides of this repository publish from the same GitHub account, so nothing in the record says who spoke. A verdict line says it in words, at the top of the comment, before anything else.

## The line

The first line of a verdict comment is exactly:

```
[review: clinic | APPROVE | <full sha>]
[review: clinic | REQUEST CHANGES | <full sha>]
[review: clinic | NOT YET | <full sha>]
```

`review:` and then the side, by role - `clinic` for the side that owns this repository, `design` for the other - then one of the three verdict words, then the full 40-character sha the verdict is about, with pipes between the parts and no other punctuation. The rest of the comment is free text: what was read, what was run, what the run proves and what it does not.

The two sides are labelled by role and not by name: `clinic` is the side that owns this repository, and `design` is the side that works
with it. A role says who is speaking without publishing anyone's name, and it stays right when the person behind it changes.

## The three words

- **APPROVE** - the head is ready to merge as it stands: every check on that sha is settled and none failed, and the reviewer read the change.
- **REQUEST CHANGES** - there is a finding the author has to fix. Each finding names the line, the failing step, or the statement the code contradicts; anything else is a note and is never held on.
- **NOT YET** - no verdict is being given yet: checks are still running, the head moved, or the reviewer verified something and is not approving yet. A comment that verifies and says it will approve later is a NOT YET and carries that word in its first line, so nobody has to read intent into it.

## No merge without a matching verdict

A pull request is merged only when the newest verdict on it is an APPROVE whose sha is the head being merged. A verdict does not carry to a moved head in either direction: a head that moved after an APPROVE needs a new verdict, and so does one that moved after a REQUEST CHANGES.

## The merge comment

The merge comment reproduces the approval line verbatim and links the approval comment. If the approval is not there, or its sha is not the head, the merge does not happen.

## What the label is not

The label is for clarity and is not authentication: both sides publish from the same account, so a verdict line states who is speaking and does not prove it. What has to be proved is proved by the comment's content - the sha that was checked, the run that was read, and the case that was run.
