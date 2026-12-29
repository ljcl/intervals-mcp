import preview from "@intervals-mcp/design-system/preview";

/**
 * The shared design-system preview plus `tags: ["autodocs"]`, which generates
 * a "Docs" page for every component from its stories and JSDoc.
 *
 * The docs indexer reads `tags` from this file's source and never follows the
 * import, so the tag must be a literal inside this default export. Beside a
 * re-export (`export { default } from …`) Storybook 11 ignores it and drops
 * every Docs page without a warning; `bun run check:story-docs` catches that.
 * Spread the preview's input rather than wrap it in a second `definePreview`,
 * which would apply the React annotations twice. Of the preview object itself
 * Storybook reads nothing here, and then the Host Theme toolbar is not shown and
 * `hostTheme` in a URL is refused. A story opts out with
 * `tags: ["!autodocs"]` (see Compare Activities' interaction-only story).
 */
export default { ...preview.input, tags: ["autodocs"] };
