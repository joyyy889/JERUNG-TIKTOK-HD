// Resolve and cache the pinned Pyodide wheel before starting the isolated
// browser. The browser lab can then run with same-origin static dependencies.
import {loadPyodide} from 'pyodide';
const runtime=await loadPyodide();
await runtime.loadPackage('numpy');
console.log('WASM NumPy',runtime.runPython('import numpy; numpy.__version__'));
