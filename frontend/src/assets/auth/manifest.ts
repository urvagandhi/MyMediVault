export interface ResolvedImageSources {
  avif800: string;
  avif1400: string;
  webp800: string;
  webp1400: string;
  fallback: string;
}

export interface AuthImageAsset {
  id: string;
  lqip: string;
  width: number;
  height: number;
  load: () => Promise<ResolvedImageSources>;
}

const makeLoader = (
  avif800: () => Promise<{ default: string }>,
  avif1400: () => Promise<{ default: string }>,
  webp800: () => Promise<{ default: string }>,
  webp1400: () => Promise<{ default: string }>,
  fallback: () => Promise<{ default: string }>,
) => async (): Promise<ResolvedImageSources> => {
  const [a8, a14, w8, w14, fb] = await Promise.all([
    avif800(),
    avif1400(),
    webp800(),
    webp1400(),
    fallback(),
  ]);
  return {
    avif800: a8.default,
    avif1400: a14.default,
    webp800: w8.default,
    webp1400: w14.default,
    fallback: fb.default,
  };
};

export const AUTH_BG_ASSETS: readonly AuthImageAsset[] = [
  {
    id: "auth-bg-1",
    width: 1400,
    height: 936,
    lqip: "data:image/webp;base64,UklGRsIAAABXRUJQVlA4ILYAAABQBACdASoYABAAPt1apkyopSOiMAgBEBuJZQC7BagBp1gZfMUqALf0e4XAAP55NiM7x+yN4/IrwT9Gp0xB70TVxKQUP8rUchbT8aSC++78QhMat+DP35l/0+4OX1OXRxU/zGUZjn3AmdD4GMZ6+fjOMN+ym+X8ffse1Jv3Lm9UODxV4dARVLje50DlH4ixSrAawSRUjzQJpplsfApgwtvrZwWyGL71KfEvT79Ur9hZ2YO5nijgAA==",
    load: makeLoader(
      () => import("./auth-bg-1-800.avif"),
      () => import("./auth-bg-1-1400.avif"),
      () => import("./auth-bg-1-800.webp"),
      () => import("./auth-bg-1-1400.webp"),
      () => import("./auth-bg-1.jpg"),
    ),
  },
  {
    id: "auth-bg-2",
    width: 1400,
    height: 2104,
    lqip: "data:image/webp;base64,UklGRtYAAABXRUJQVlA4IMoAAAAwBgCdASoYACQAPt1iqU+opSOiJWzJEBuJZwDP3At8cXF732lsbfMayFbxdavOrrPLIyXosPcWvtWAAP70LgiMgpnUWznS3gkNHgLpGhz1OJkiPJIMBUl6c22ksFPdU2IFoAmFYbFhWEL0lHkBFhu9AhFQo6zQmWwBXCHiivipQQCgGfShROiR/8/ROj9pJQoARohkei8EXdw1nMOVQnvnJqC4f/Zb3vuAnsAci43Y5XnoJIx/Sbq/2jJZ9TLpUiSEyfYXNNBf2gAA",
    load: makeLoader(
      () => import("./auth-bg-2-800.avif"),
      () => import("./auth-bg-2-1400.avif"),
      () => import("./auth-bg-2-800.webp"),
      () => import("./auth-bg-2-1400.webp"),
      () => import("./auth-bg-2.jpg"),
    ),
  },
  {
    id: "auth-bg-3",
    width: 1400,
    height: 900,
    lqip: "data:image/webp;base64,UklGRrYAAABXRUJQVlA4IKoAAACQBACdASoYABAAPt1cpkyopSOiMAgBEBuJZACdIKnDCI71h/0fECwne0AnaQAA/qMqgs0F9syo+tO/a0VvJGDZnYDdnT7qT8D2Ge762Akxi1sZLSvFiL++gsuqfCEi3iatHeFaiUbGQp9qYwTDsBa+O9d/iXo8ipn9EYIe5frZMP+6O+xH3J0XQzZgEBVmWeQomC5FuG6KB1h4EkKmfc19tdnhCW0qIyAAAA==",
    load: makeLoader(
      () => import("./auth-bg-3-800.avif"),
      () => import("./auth-bg-3-1400.avif"),
      () => import("./auth-bg-3-800.webp"),
      () => import("./auth-bg-3-1400.webp"),
      () => import("./auth-bg-3.jpg"),
    ),
  },
  {
    id: "auth-bg-4",
    width: 1400,
    height: 932,
    lqip: "data:image/webp;base64,UklGRrQAAABXRUJQVlA4IKgAAAAQBACdASoYABAAPt1apkyopSOiMAgBEBuJYwCdAYvCyO9uJzt5DNoS0AD+qIXZi/A7k2FfcXfTl8b46FxVa0qYj2Bs6B+nbXlCnMa2m8NIT8FiZOPjX7hwLJBkptqobK2AqCLb+ZbQFz6wPE4oegXfpTg98TPQf/pp2pxwZ9dovdn5H6TwodMIdtZS9P6z89nnD+nXTrEzVgV9NpIzljzmcX0AJnNNAAA=",
    load: makeLoader(
      () => import("./auth-bg-4-800.avif"),
      () => import("./auth-bg-4-1400.avif"),
      () => import("./auth-bg-4-800.webp"),
      () => import("./auth-bg-4-1400.webp"),
      () => import("./auth-bg-4.jpg"),
    ),
  },
  {
    id: "auth-bg-5",
    width: 1400,
    height: 852,
    lqip: "data:image/webp;base64,UklGRrgAAABXRUJQVlA4IKwAAAAwBACdASoYAA8APt1apkyopSOiMAgBEBuJYwAD5MnRII713wlXMSS5zkAA/CEIzO4kJOsIk3FtwKcJ2uCCCnauP5pkus0MxXG+D8pdWSh9NNNk2FHsth6qPD7oQFbb91vALMtqyLUS+0ErNLgxTwfXX3EOOY8xLhe5GAOAw1eJqR9ABkV6WA0au2/NV+04PZyjuGz2DHzgQ74/v/GzFye5Ho7LKrUFca6cxAAA",
    load: makeLoader(
      () => import("./auth-bg-5-800.avif"),
      () => import("./auth-bg-5-1400.avif"),
      () => import("./auth-bg-5-800.webp"),
      () => import("./auth-bg-5-1400.webp"),
      () => import("./auth-bg-5.jpg"),
    ),
  },
];

export const FORGOT_BG_ASSETS: readonly AuthImageAsset[] = [
  {
    id: "forgot-bg-1",
    width: 1400,
    height: 1400,
    lqip: "data:image/webp;base64,UklGRroAAABXRUJQVlA4IK4AAAAQBgCdASoYABgAPt1grE8opSSiKAqpEBuJbACxDOhIA9BQrwPcyQr/HcYEFszlPKuXCXi0juCVbgAA/vTK2qckM6c+4Elz0vf7o9jtyCrf/YW3Ppyu9hFRdYpWGx1AMTjgnpjkQm1KBExBdXqtcswFyV5OhT1TQ4R/i9BEApB5rWCL40ySAf50BNMNZ3kd8sG7a7VsKafRw/jypF895TIs0Pv8/uVwPjXFKMnYAAA=",
    load: makeLoader(
      () => import("./forgot-bg-1-800.avif"),
      () => import("./forgot-bg-1-1400.avif"),
      () => import("./forgot-bg-1-800.webp"),
      () => import("./forgot-bg-1-1400.webp"),
      () => import("./forgot-bg-1.jpg"),
    ),
  },
  {
    id: "forgot-bg-2",
    width: 1400,
    height: 1400,
    lqip: "data:image/webp;base64,UklGRuQAAABXRUJQVlA4INgAAADQBQCdASoYABgAPt1iq0+opSOiKAqpEBuJYgC26PCIBtgLsAAU5E6ZiEjNShXV1RUS1Js41D4AAP700TYfmfLukUWUQlKyjivk4iPYT6nDoboAlOIjX+TZvQojgk4EFK4XScKCmSTxxuJdtUcvMLXC/BzWvqe+w06Zf5Va5y0tDQxgeYGX8OuIGOunqRAR0cqF5/czah0Ywld+f/iXPiSW29tLqPx6reGe+eWDyv++0eXR/HnZ5071vrISmNlKIfIzZNz57EiyCjleJT0N+cvx4YC2qoc4AAA=",
    load: makeLoader(
      () => import("./forgot-bg-2-800.avif"),
      () => import("./forgot-bg-2-1400.avif"),
      () => import("./forgot-bg-2-800.webp"),
      () => import("./forgot-bg-2-1400.webp"),
      () => import("./forgot-bg-2.jpg"),
    ),
  },
  {
    id: "forgot-bg-3",
    width: 1400,
    height: 1056,
    lqip: "data:image/webp;base64,UklGRrQAAABXRUJQVlA4IKgAAADQBACdASoYABIAPt1gqE4opaOiMBgIARAbiWwAnQMsE5yF/w8ML3JqtN118F14AAD+9Nv6c9ng/k05wOEt5qSrLkMwX6U+c9pl/XxKKihIXNLq9r06vEX/SF/XJhSCL8z1HBwRzSQnEayiSq7ok2OYFMHoKSECzW16viwnHlcu/PqICxbX29TAJosimToRYsJ7Gv5fE/zxbXOhMr/i6m8qM7ZVDe4SNAA=",
    load: makeLoader(
      () => import("./forgot-bg-3-800.avif"),
      () => import("./forgot-bg-3-1400.avif"),
      () => import("./forgot-bg-3-800.webp"),
      () => import("./forgot-bg-3-1400.webp"),
      () => import("./forgot-bg-3.jpg"),
    ),
  },
];
