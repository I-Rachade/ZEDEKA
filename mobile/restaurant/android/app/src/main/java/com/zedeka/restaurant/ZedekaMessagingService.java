package com.zedeka.restaurant;

import androidx.annotation.NonNull;
import com.google.firebase.messaging.RemoteMessage;
import io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService;

// Remplace le service Firebase du plugin (voir AndroidManifest.xml) : les appels entrants sonnent comme un vrai
// appel (CallRinger), le reste (alertes, suivi) passe au plugin comme avant.
public class ZedekaMessagingService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        if (CallRinger.handles(message.getData())) CallRinger.handle(getApplicationContext(), message.getData());
        // Le plugin prévient aussi la page ouverte, qui se met à jour tout de suite.
        super.onMessageReceived(message);
    }
}
