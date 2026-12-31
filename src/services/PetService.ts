import { PET_SPECIES, findPetSpecies, PetSpecies } from '../data/pets';
import User from '../models/User';

// El catalogo de mascotas y la mascota que ha elegido cada usuario.
// Las especies son estaticas (src/data/pets.ts); lo que el usuario elige se guarda en su campo
// petSpecies. El dueno sale siempre del token, nunca de la peticion.

// El catalogo entero: cada especie con su id, su nombre y su estilo
export const listPetSpecies = (): PetSpecies[] => PET_SPECIES.map((species) => ({ ...species }));

// La mascota actual del usuario: la especie que ha elegido, con su nombre y su estilo.
// null si aun no ha elegido ninguna (no es un 404: la app decide que mostrar).
// Si el id guardado ya no existe en el catalogo (una especie retirada), tambien es null.
export const getMyPet = async (userId: string): Promise<PetSpecies | null> => {
    const user = await User.findById(userId).select('petSpecies');

    if (!user?.petSpecies) {
        return null;
    }

    return findPetSpecies(user.petSpecies) ?? null;
};

// Guarda la especie elegida por el usuario. La existencia de la especie ya la ha comprobado Joi
// en la ruta; si aun asi no existiera, no se guarda nada y se devuelve null.
export const chooseMyPet = async (userId: string, speciesId: string): Promise<PetSpecies | null> => {
    const species = findPetSpecies(speciesId);

    if (!species) {
        return null;
    }

    await User.updateOne({ _id: userId }, { $set: { petSpecies: species.id } });

    return species;
};

export default { listPetSpecies, getMyPet, chooseMyPet };