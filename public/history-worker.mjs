import {searchProfileArchive} from '/src/intake/profile-search.mjs'
import { discoverRelevant, fictionalExport } from '/src/intake/auto-search.mjs'

self.addEventListener('message', async ({data}) => {
  try {
    if(data.action==='profile'){self.postMessage({result:await searchProfileArchive(data.file,data.scope)});return}
    const file = data.fixture ? fictionalExport() : data.file
    const result = await discoverRelevant(file, data.scope, {complaint: data.complaint})
    self.postMessage({result})
  } catch (error) {
    self.postMessage({error: error.message || 'This archive could not be searched.'})
  }
})

