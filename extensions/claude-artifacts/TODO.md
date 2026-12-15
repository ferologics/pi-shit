# TODO

## Next

- [ ] Include a Doc's comment threads in `claude_artifact` reads. First check whether the viewer renders them in the page (its code has a `CommentRail` chunk) or loads them only when the comment rail opens.

## Later (only if needed)

- [ ] Post comments on a Doc. Only works where the user has commenter access, not as a reader. The Claude Docs connector refuses link-shared docs, so this has to go through the headless browser session, either by driving the comment UI or by finding the call the viewer makes and sending it from the page. It posts as the user on someone else's doc, so it needs an interactive confirmation like `slack_post_reply_url`.
