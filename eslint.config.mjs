import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'database/supabase/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
