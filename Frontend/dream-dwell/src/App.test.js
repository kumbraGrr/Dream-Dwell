import { render } from '@testing-library/react';
import App from './App';

// Smoke test: the full app tree (router + auth provider + lazy pages) must
// mount without throwing. Auth redirects mean there is no stable text to
// assert on — rendering without an exception is the contract here.
test('renders without crashing', () => {
  render(<App />);
});
