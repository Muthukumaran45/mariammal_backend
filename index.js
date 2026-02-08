const express = require('express');
const admin = require('firebase-admin');
const bodyParser = require('body-parser');

// Initialize Firebase Admin SDK with service account
const serviceAccount = require('./Admin_Service_Account.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const app = express();
app.use(bodyParser.json());

const firestore = admin.firestore();

// Send notification helper (multicast)
async function sendNotification(fcmTokens, title, body, data = {}) {
  if (!fcmTokens || fcmTokens.length === 0) {
    console.log('No FCM tokens provided');
    return;
  }

  const message = {
    notification: { title, body },
    data, // optional custom payload
    tokens: fcmTokens, // multicast!
  };

  try {
    const response = await admin.messaging().sendEachForMulticast(message);

    // Clean up invalid tokens
    response.responses.forEach((r, i) => {
      if (!r.success) {
        console.error('Failed token:', fcmTokens[i], r.error?.message);
        // 👉 Here you can remove invalid token from Firestore
      }
    });

    console.log(`Notifications sent: ${response.successCount}, failed: ${response.failureCount}`);
  } catch (error) {
    console.error('Error sending notification:', error);
  }
}

// 🔹 Notify admin about new order
app.post('/notify-admin', async (req, res) => {
  const { userName } = req.body;
  if (!userName) return res.status(400).send('Missing userName');

  try {
    const adminSnapshot = await firestore
      .collection('users')
      .where('role', '==', 'admin')
      .get();

    const adminFcmTokens = [];
    adminSnapshot.forEach(doc => {
      const data = doc.data();
      if (Array.isArray(data.fcmTokens)) {
        adminFcmTokens.push(...data.fcmTokens);
      } else if (data.fcmToken) {
        adminFcmTokens.push(data.fcmToken);
      }

    });

    if (adminFcmTokens.length === 0) {
      return res.status(404).send('No admin FCM tokens found');
    }

    await sendNotification(
      adminFcmTokens,
      '🛒 New Order Received',
      `Order placed by ${userName}`,
      { type: 'ORDER_PLACED' }
    );

    res.status(200).send(`Notified ${adminFcmTokens.length} admin devices`);
  } catch (error) {
    console.error(error);
    res.status(500).send('Server error');
  }
});

// 🔹 Notify user when order is ready
app.post('/notify-user', async (req, res) => {
  const { userId } = req.body;
  if (!userId) return res.status(400).send('Missing userId');

  try {
    const userDoc = await firestore.collection('users').doc(userId).get();
    const tokens = userDoc.exists ? userDoc.data().fcmTokens || [] : [];

    if (tokens.length === 0) {
      return res.status(404).send('User FCM tokens not found');
    }

    await sendNotification(tokens, '✅ Order Ready', 'Your order is ready for pickup.', {
      type: 'ORDER_READY',
      userId,
    });

    res.status(200).send('User notified');
  } catch (error) {
    console.error(error);
    res.status(500).send('Server error');
  }
});

// Start server
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`server running on port ${PORT}`);
});
