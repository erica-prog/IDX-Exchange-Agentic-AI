// The web client reads Vite's `import.meta.env`, which Vite defines when it builds the page. The root project
// type-checks that file for its unit tests (test/ui), where no Vite types are loaded: the value may be absent.
interface ImportMeta {
  readonly env?: { readonly VITE_IDX_CLIENT?: string };
}
