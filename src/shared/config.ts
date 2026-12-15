export const REPO_OWNER = 'michaellearns30-ship-it'
export const REPO_NAME = 'workshop'
export const REPO_BRANCH = 'main'

export const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`
export const RAW_URL = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/workshop.json`
export const CONTENTS_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/workshop.json`
export const REPO_API_URL = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`
export const LIVE_URL = 'https://michaellearns30-ship-it.github.io/workshop/'

/** Public shared store. The publishable key is safe to ship in the page. */
export const SUPABASE_URL = 'https://tlkvwteyhlplrnszjhqv.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_rqTZkbcMU_wDP2Gx3bAlGA_93DZvSr8'
export const LEDGER_ID = 'the-workshop'

export const LEDGER_DATA_URL = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/data/workshop.json`

/** Filled in after the Freebuff site is published. The page hides the link when this is empty. */
export const FREEBUFF_URL = ''
