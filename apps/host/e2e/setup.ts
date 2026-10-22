import {assertGatewayUp} from './gateway';

beforeAll(async () => {
  await assertGatewayUp();
});
