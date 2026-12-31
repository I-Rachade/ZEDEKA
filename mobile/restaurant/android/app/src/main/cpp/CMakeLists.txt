# Moteur du serveur local dans l'appli (ServeurLocalService) : Node.js pour Android (nodejs-mobile, libnode.so) lancé
# par une petite bibliothèque JNI. libnode/ est téléchargé par la tâche Gradle « telechargerNode » (app/build.gradle).
cmake_minimum_required(VERSION 3.22.1)
project(serveurlocal)

add_library(serveurlocal SHARED serveurlocal.cpp)
include_directories(${CMAKE_SOURCE_DIR}/../../../libnode/include/node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES IMPORTED_LOCATION ${CMAKE_SOURCE_DIR}/../../../libnode/bin/${ANDROID_ABI}/libnode.so)

find_library(log-lib log)
target_link_libraries(serveurlocal libnode ${log-lib})
