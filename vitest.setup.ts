import { configure } from '@testing-library/react'

// Under the whole suite, 285 files share the CPU, and a page that shows what a test waits for in
// well under a second alone took more than 3 s to (#159: the layout's redirect from the login). A
// broken page still fails, only later.
configure({ asyncUtilTimeout: 10_000 })

// jsdom lays nothing out, and the kit's checkboxes, radios and dialogs measure themselves.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
