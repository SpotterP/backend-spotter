import { config } from '../config/config';
import User from '../models/User';

// Cuantos usuarios hay conectados ahora: los que han hecho algo con la sesion iniciada en los ultimos minutos
// y no han cerrado sesion despues. Cuenta cuentas, no navegadores: una persona con dos pestañas cuenta una sola vez.
const getOnlineUsers = async () => {
    const since = new Date(Date.now() - config.stats.onlineMinutes * 60 * 1000);

    return User.countDocuments({
        isDeleted: false,
        lastSeenAt: { $gte: since },
        // Si cerro sesion, su ultima actividad tiene que ser posterior al cierre (es decir, que ha vuelto a entrar)
        $expr: { $gt: ['$lastSeenAt', { $ifNull: ['$loggedOutAt', new Date(0)] }] }
    });
};

export default { getOnlineUsers };
