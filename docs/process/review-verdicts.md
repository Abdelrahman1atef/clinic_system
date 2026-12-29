# Review verdicts

Both sides of this repository publish from the same GitHub account, so nothing in the record says who spoke. A verdict line says it in words, at the top of the comment, before anything else.

This convention applies from the commit that adds this file to master, and not before.

## The line

The first line of a verdict comment is exactly:

```
[review: clinic | APPROVE | <full sha>]
[review: clinic | REQUEST CHANGES | <full sha>]
[review: clinic | NOT YET | <full sha>]
```

`review:` and then the side, by role - `clinic` for the side that does the product and plan work, `design` for the side that does the design and the pre-merge review - then one of the three verdict words, then the full 40-character sha the verdict is about, with pipes between the parts and no other punctuation. The rest of the comment is free text: what was read, what was run, what the run proves and what it does not.

The two sides are labelled by role and not by name. `clinic` does the product and plan work; `design` does the design and the pre-merge review.
A role says who is speaking without publishing anyone's name, and it stays right when the person behind it changes.

## The three words

- **APPROVE** - the head is ready to merge as it stands: every check on that sha is settled and none failed, and the reviewer read the change.
- **REQUEST CHANGES** - there is a finding the author has to fix. Each finding names the line, the failing step, or the statement the code contradicts; anything else is a note and is never held on.
- **NOT YET** - no verdict is being given yet: checks are still running, the head moved, or the reviewer verified something and is not approving yet. A comment that verifies and says it will approve later is a NOT YET and carries that word in its first line, so nobody has to read intent into it.

## No merge without a matching verdict

A pull request is merged only when the newest verdict on it is an APPROVE whose sha is the head being merged. If the approval is not there, or its sha is not the head, there is no merge.

## A verdict does not carry to a moved head

A verdict that was given at a head that has since moved is not a verdict on the new head, in either direction. An APPROVE does not carry
forward, and neither does a REQUEST CHANGES: a moved head is reviewed again, and the new verdict names the new sha. Reading a verdict as
standing until it is withdrawn is how a change nobody reviewed gets merged on the strength of one that was.

## The merge comment

The merge comment reproduces the approval line verbatim and links the approval comment, so the record of the merge names the verdict it stood on.

## What the label is not

The label is for clarity and is not authentication: both sides publish from the same account, so a verdict line states who is speaking and does not prove it. What has to be proved is proved by the comment's content - the sha that was checked, the run that was read, and the case that was run.

When the origin of a verdict is unclear - two comments that disagree about who spoke, or a line whose speaker cannot be established - the reader asks the other side directly before acting on it, and does not merge on the strength of the line alone.
