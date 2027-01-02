import { afterAll, beforeAll } from "vitest";

// jsdom has one document and no LockManager. Grant the fallback writer to this
// document. Browser tests exercise actual cross-document exclusion.
let original: PropertyDescriptor | undefined;
beforeAll(() => {
  original = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      async request(
        name: string,
        options: LockOptions | LockGrantedCallback<unknown>,
        callback?: LockGrantedCallback<unknown>,
      ) {
        const grant = typeof options === "function" ? options : callback;
        return await grant?.({ name, mode: "exclusive" });
      },
    },
  });
});
afterAll(() => {
  window.dispatchEvent(new Event("pagehide"));
  if (original) Object.defineProperty(navigator, "locks", original);
  else Reflect.deleteProperty(navigator, "locks");
});
