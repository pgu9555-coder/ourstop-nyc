/* Reproducibility guard for the checked-in official Supabase browser bundle.
 * Source: https://unpkg.com/@supabase/supabase-js@2.49.1/dist/umd/supabase.js */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const file = path.resolve(__dirname, '..', 'vendor', 'supabase.js');
const expected = 'FCBF015D9A51EB5F481BCBF4248FDF9D61401D6317D08A9FB09AF7D71896A395';
const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').toUpperCase();
if (actual !== expected) throw new Error(`vendor/supabase.js checksum mismatch: ${actual}`);
console.log('@supabase/supabase-js 2.49.1 browser asset checksum verified:', actual);
