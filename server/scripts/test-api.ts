import axios from 'axios';

const API_URL = 'http://localhost:5000/api/v1';

async function runTests() {
  console.log('--- Starting API Tests ---');
  let token = '';

  try {
    // 1. Login
    console.log('\n[1] Testing Login...');
    const loginRes = await axios.post(`${API_URL}/auth/login`, {
      email: 'admin@clinic.com',
      password: 'password123'
    });
    token = loginRes.data.token;
    console.log(`✅ Login successful! Token received.`);

    // 2. Fetch Organizations
    console.log('\n[2] Testing Organizations...');
    const orgId = loginRes.data.user.organization_id;
    const orgRes = await axios.get(`${API_URL}/organizations/${orgId}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    console.log(`✅ Fetched org: ${orgRes.data.name}`);

    // 3. Fetch Users
    console.log('\n[3] Testing Users...');
    const usersRes = await axios.get(`${API_URL}/users`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    console.log(`✅ Fetched users count: ${usersRes.data.length}`);

    console.log('\n✅ ALL MVP PHASE 1 BACKEND TESTS PASSED!');
  } catch (error: any) {
    console.error('❌ Test failed:', error.response?.data || error.message);
  }
}

runTests();
