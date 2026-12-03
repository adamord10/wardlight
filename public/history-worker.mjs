import { discoverRelevant, fictionalExport } from '/src/intake/auto-search.mjs'

self.addEventListener('message', async ({data}) => {
  try {
    const file = data.fixture ? fictionalExport() : data.file
    const result = await discoverRelevant(file, data.scope, {complaint: data.complaint})
    self.postMessage({result})
  } catch (error) {
    self.postMessage({error: error.message || 'This archive could not be searched.'})
  }
})

