import 'server-only';
import { formatCateringAlert, formatReservationAlert, formatShiftAlert, sendAdminAlert } from './telegram';

export async function sendTelegramSamples() {
  const sample = { name: 'Sample Guest <Test>', phone: '+16505550100', date: '2030-01-15', time: '6:30 PM' };
  const messages = [
    formatReservationAlert({ ...sample, guests: 4, comments: 'Sample reservation & notes', timezone: 'America/Los_Angeles' }),
    formatCateringAlert({ ...sample, partySize: '25', specialRequests: 'Sample catering & notes' }),
    formatShiftAlert({ shift: 'lunch', open: 660 }, 30),
  ];
  const delivered = [];
  for (const message of messages) delivered.push(await sendAdminAlert(`<b>TEST · No action needed</b>\n${message}`));
  return { reservation: delivered[0], catering: delivered[1], shift: delivered[2] };
}
