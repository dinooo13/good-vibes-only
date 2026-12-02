# retry-kit

A tiny helper that retries an async function.

```js
import { withRetry } from "./src/retry.js";
const data = await withRetry(() => fetchJson(url), { attempts: 3 });
```
